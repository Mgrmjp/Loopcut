import { direct } from './doctor.mjs'
import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import serve from '@fastify/static'
import { spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdtemp, mkdir, open, readdir, rm, stat, utimes } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { basename, dirname } from 'node:path'
import { youtube } from './shared.ts'
import { prepare, render, streamingSource, valid } from './media.mjs'
import { UploadError, uploadGif, giphySettings, setKey } from './giphy.mjs'

const app = Fastify()
const port = Number(process.env.PORT || 4173)
const host = `127.0.0.1:${port}`
const token = randomUUID()
const ttl = 1800000
const prefix = `loopcut-${process.getuid()}-`
const remove = async (path) => path && rm(path, { recursive: true, force: true })
for (const entry of await readdir(tmpdir(), { withFileTypes: true })) {
  if (
    !entry.isDirectory() ||
    !entry.name.startsWith(prefix) ||
    !/^[a-zA-Z0-9]{6}$/.test(entry.name.slice(prefix.length))
  )
    continue
  const path = `${tmpdir()}/${entry.name}`
  const info = await stat(path)
  if (info.uid === process.getuid() && Date.now() - info.mtimeMs > ttl) await remove(path)
}
const root = await mkdtemp(`${tmpdir()}/${prefix}`)
const demo = {
  file: `${import.meta.dirname}/dist/sunset.webm`,
  seek: 0,
  index: 0,
  display: 'setsar=1',
  info: {
    id: randomUUID(),
    start: 4000,
    origin: 0,
    until: 12000,
    duration: 12000,
    width: 1440,
    height: 810,
    preview: '/sunset.webm',
    strip: '/strip.jpg',
  },
}
let source = demo,
  output,
  active,
  last = Date.now()
const jobs = new Map()
const uploads = new Map()
const invalid = (reply, msg = 'Invalid input.') => reply.code(400).send({ error: msg })
app.addHook('onRequest', async (req, reply) => {
  const write = !['GET', 'HEAD'].includes(req.method)
  if (
    req.headers.host !== host ||
    ((write || req.headers.origin) && req.headers.origin !== `http://${host}`) ||
    (write && req.headers['x-session'] !== token)
  )
    return reply.code(403).send()
  reply.header('Cross-Origin-Resource-Policy', 'same-origin').header('X-Content-Type-Options', 'nosniff')
  reply.header(
    'Content-Security-Policy',
    "default-src 'self'; frame-src https://www.youtube.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; object-src 'none'",
  )
  last = Date.now()
})
await app.register(multipart, { limits: { files: 1, fileSize: 4 * 1024 ** 3, parts: 2 } })
await app.register(serve, { root: `${import.meta.dirname}/dist` })
app.get('/session', async (_, reply) =>
  reply.header('Cache-Control', 'no-store').send({
    token,
    direct,
    demo: demo.info,
    pingPong: true,
    giphy: await giphySettings(),
    current: source.info,
    result: output?.result,
  }),
)

function command(job, name, args, onLog) {
  return new Promise((resolve, reject) => {
    if (job.cancelled) return reject(Error('Cancelled'))
    const child = (job.child = spawn(name, args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'] }))
    let data = '',
      errors = ''
    child.stdout.on('data', (chunk) => {
      data += chunk
      if (onLog) {
        onLog(data)
        data = data.slice(-600)
      }
    })
    child.stderr.on('data', (chunk) => {
      const log = errors + chunk
      onLog?.(log)
      errors = log.slice(-600)
    })
    child.on('error', reject)
    child.on('close', (code) => {
      job.child = null
      if (code === 0 && !job.cancelled) return resolve(data)
      if (!job.cancelled && name.startsWith('ff')) console.warn(errors)
      reject(
        Error(
          name.startsWith('ff')
            ? 'FFmpeg could not process this video.'
            : 'Import failed. Choose a matching file instead.',
        ),
      )
    })
  })
}
function stop(job) {
  job.cancelled = true
  job.stream?.destroy()
  if (job.child?.pid) {
    try {
      process.kill(-job.child.pid, 'SIGKILL')
    } catch (e) {
      if (e.code !== 'ESRCH') throw e
    }
  }
  return job.done
}
function launch(work, remote = false) {
  const id = randomUUID(),
    dir = `${root}/${id}`,
    state = { stage: 'Preparing' }
  const job = (active = { id, dir, state, run: (...args) => command(job, ...args) })
  jobs.set(id, state)
  if (jobs.size > 32) jobs.delete(jobs.keys().next().value)
  const timer = setTimeout(() => stop(job), 600000)
  const fetchTimer = remote && setTimeout(() => {
    if (state.stage === 'Checking video' || state.stage === 'Fetching clip') stop(job)
  }, 90000)
  job.done = (async () => {
    try {
      await mkdir(dir)
      const next = await work(job)
      if (job.cancelled) throw Error()
      const old = []
      if (next.info) {
        old.push(source.dir)
        if (next.info.id !== source.info.id) {
          old.push(source.upload, output?.dir)
          output = null
        }
        source = next
      } else {
        if (job.prepared) {
          old.push(source.dir)
          source = job.prepared
          state.source = source.info
        }
        old.push(output?.dir)
        output = next
      }
      for (const path of old) await remove(path).catch(console.error)
      state.result = next.info || next.result
    } catch (e) {
      state.error = job.cancelled ? 'Cancelled or timed out.' : e.message
      await remove(dir)
      await remove(job.cacheDir)
    } finally {
      clearTimeout(timer)
      clearTimeout(fetchTimer)
      active = null
    }
  })()
  return { id }
}
async function reset() {
  if (active) await stop(active)
  const old = [source.dir, source.upload, output?.dir]
  source = demo
  output = null
  jobs.clear()
  await Promise.all(old.map(remove))
}
async function videoHeader(path) {
  const file = await open(path, 'r')
  try {
    const header = Buffer.alloc(8)
    await file.read(header)
    return (
      header.readUInt32BE() === 0x1a45dfa3 ||
      ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].includes(header.toString('latin1', 4))
    )
  } finally {
    await file.close()
  }
}
app.post('/sources', async (req, reply) => {
  if (active) return reply.code(409).send({ error: 'A job is already running.' })
  const id = randomUUID()
  const start = req.isMultipart() ? Number(req.query.start || 0) : (req.body?.start ?? 0)
  if (!Number.isSafeInteger(start) || start < 0) return invalid(reply)
  if (!req.isMultipart()) {
    const url = req.body?.url
    if (!direct || typeof url !== 'string' || youtube(url)?.url !== url)
      return invalid(reply, 'Direct import unavailable. Choose a file.')
    return launch((job) => streamingSource(job, { id, url }, start), true)
  }
  const data = await req.file()
  if (!data || !/\.(mp4|mov|webm)$/i.test(data.filename)) return invalid(reply, 'Choose MP4, MOV or WebM.')
  if (active) return invalid(reply, 'Busy.')
  const path = `${root}/${id}`
  // Keep the original across preview window replacements.
  const upload = {
    stream: data.file,
    done: pipeline(data.file, createWriteStream(path, { flags: 'wx' })).catch(() => false),
  }
  active = upload
  try {
    if ((await upload.done) === false || data.file.truncated || upload.cancelled) throw Error()
    if (!(await videoHeader(path))) {
      await remove(path)
      return invalid(reply, 'Choose a valid MP4, MOV or WebM file.')
    }
  } catch {
    await remove(path)
    return invalid(reply, 'Upload failed or exceeds 4 GiB.')
  } finally {
    active = null
  }
  return launch(async (job) => {
    try {
      return { ...(await prepare(job, { id, file: path }, start)), upload: path }
    } catch (e) {
      await remove(path)
      throw e
    }
  })
})
app.post('/sources/:id/windows', async (req, reply) => {
  const start = req.body?.start
  if (
    active ||
    source === demo ||
    source.info.id !== req.params.id ||
    !Number.isSafeInteger(start) ||
    start < 0 ||
    start >= source.info.duration
  )
    return invalid(reply)
  const next = { ...source, id: source.info.id }
  if (source.url) return launch(job => streamingSource(job, next, start))
  return launch(async job => ({ ...await prepare(job, next, start), upload: source.upload }))
})
app.post('/renders', async (req, reply) => {
  if (active || req.body?.source !== source.info.id || !valid(req.body, source.info)) return invalid(reply)
  if (!source.info.videoId) return launch(job => render(job, source, req.body))
  return launch(async job => {
    // Keep downloaded media separate from the replaceable GIF, and commit both only on success.
    job.cacheDir = `${root}/${randomUUID()}`
    await mkdir(job.cacheDir)
    job.prepared = await prepare({ ...job, dir: job.cacheDir }, { ...source, id: source.info.id }, req.body.start)
    if (!valid(req.body, job.prepared.info)) throw Error('Cut outside downloaded video. Adjust the Out point.')
    return render(job, job.prepared, req.body)
  }, true)
})
app.route({
  method: ['POST', 'DELETE'],
  url: '/giphy/key',
  async handler(req, reply) {
    try {
      return await setKey(req.method === 'DELETE' ? null : req.body?.key ?? '')
    } catch (error) {
      if (error instanceof UploadError) return invalid(reply, error.message)
      return reply.code(500).send({ error: 'Could not update the local GIPHY key file.' })
    }
  },
})
app.post('/giphy/uploads', async (req, reply) => {
  const render = output
  if (!render || req.body?.url !== render.result.url) return invalid(reply, 'This GIF is no longer available.')
  if (render.result.giphyUrl !== undefined) return { url: render.result.giphyUrl }
  if (render.uploading) return reply.code(409).send({ error: 'Upload already in progress.' })
  render.uploading = true
  const id = randomUUID()
  const state = {
    stage: 'Starting', bytes: 0, total: render.result.bytes, fraction: 0, startedAt: Date.now(),
  }
  uploads.set(id, state)
  if (uploads.size > 32) uploads.delete(uploads.keys().next().value)
  void (async () => {
    try {
      render.result.giphyUrl = await uploadGif(render, req.body, state)
      state.result = { url: render.result.giphyUrl }
      state.stage = 'Done'
    } catch (error) {
      state.stage = 'Error'
      state.error = error instanceof UploadError
        ? error.message
        : 'Upload status unknown. Check GIPHY before retrying.'
    } finally {
      render.uploading = false
    }
  })()
  return { id }
})
app.get('/giphy/uploads/:id', async (req, reply) => uploads.get(req.params.id) || reply.code(404).send())
app.get('/jobs/:id', async (req, reply) => jobs.get(req.params.id) || reply.code(404).send())
app.delete('/jobs/:id', async (req) => {
  if (active?.id === req.params.id) await stop(active)
  return {}
})
app.delete('/sources/:id', async (req) => {
  if (source.info.id === req.params.id) await reset()
  return {}
})
for (const [route, file] of [
  ['preview', 'preview.webm'],
  ['strip', 'strip.jpg'],
])
  app.get(`/sources/:id/${route}`, async (req, reply) =>
    source.dir && source.info.id === req.params.id
      ? reply.sendFile(file, source.dir)
      : reply.code(404).send(),
  )
app.get('/renders/:id.gif', async (req, reply) => {
  if (!output || output.result.url !== req.url) return reply.code(404).send()
  return reply
    .header('Content-Disposition', `inline; filename="${output.result.filename}"`)
    .sendFile(basename(output.file), dirname(output.file))
})
setInterval(async () => {
  if (Date.now() - last >= ttl) {
    await reset()
    last = Date.now()
  }
  await utimes(root, new Date(last), new Date(last))
}, 15000).unref()
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, async () => {
    const closing = app.close()
    if (active) await stop(active)
    await closing
    await remove(root)
    process.exit()
  })
console.log(await app.listen({ host: '127.0.0.1', port }))
