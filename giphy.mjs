import { createReadStream } from 'node:fs'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'

export class UploadError extends Error {}

const directory = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'loopcut')
const keyFile = join(directory, 'giphy.key')

async function getKey() {
  if (process.env.GIPHY_API_KEY) return process.env.GIPHY_API_KEY
  try {
    return (await readFile(keyFile, 'utf8')).trim()
  } catch (error) {
    if (error.code === 'ENOENT') return ''
    throw error
  }
}

export async function giphySettings() {
  const managed = Boolean(process.env.GIPHY_API_KEY)
  return { configured: Boolean(await getKey()), managed, channel: managed ? process.env.GIPHY_USERNAME : undefined }
}

export async function setKey(key) {
  if (process.env.GIPHY_API_KEY) throw new UploadError('The server environment manages this key.')
  if (key === null) {
    await rm(keyFile, { force: true })
  } else {
    if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{1,256}$/.test(key))
      throw new UploadError('Enter a GIPHY API key without spaces.')
    await mkdir(directory, { recursive: true, mode: 0o700 })
    try {
      await writeFile(keyFile, key, { flag: 'wx', mode: 0o600 })
    } catch (error) {
      if (error.code === 'EEXIST' && (await getKey()) === key) return giphySettings()
      if (error.code === 'EEXIST') throw new UploadError('A key is already saved. Refresh and forget it before replacing it.')
      throw error
    }
  }
  return giphySettings()
}

export async function uploadGif(output, body, progress = {}, signal) {
  const { tags, sourceUrl } = body
  if (typeof tags !== 'string' || tags.length > 2000) throw new UploadError('Use up to 2,000 characters for tags.')
  const url = typeof sourceUrl === 'string' && URL.parse(sourceUrl)
  if (sourceUrl !== '' && (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password))
    throw new UploadError('Enter a public HTTP or HTTPS source URL or leave it blank.')
  if (output.result.bytes > 100_000_000) throw new UploadError('GIPHY accepts files up to 100 MB.')
  const key = await getKey()
  if (!key) throw new UploadError('No GIPHY key saved. Refresh and enter a key.')
  const { size } = await stat(output.file)

  const clean = value => String(value).replace(/[\r\n]+/g, ' ').trim()
  const boundary = `loopcut${randomBytes(16).toString('hex')}`
  const field = (name, value) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${clean(value)}\r\n`
  const head = Buffer.from([
    field('api_key', key),
    ...(process.env.GIPHY_API_KEY && process.env.GIPHY_USERNAME
      ? [field('username', process.env.GIPHY_USERNAME)]
      : []),
    ...(tags.trim() ? [field('tags', tags)] : []),
    ...(url ? [field('source_post_url', url.href)] : []),
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${clean(output.result.filename).replace(/"/g, '_')}"\r\nContent-Type: image/gif\r\n\r\n`,
  ].join(''))
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`)
  Object.assign(progress, { stage: 'Sending', bytes: 0, total: size, fraction: 0, updatedAt: Date.now() })
  const chunks = (async function* () {
    yield head
    for await (const chunk of createReadStream(output.file, { highWaterMark: 64 * 1024 })) {
      progress.bytes += chunk.length
      progress.fraction = Math.min(1, progress.bytes / size)
      progress.updatedAt = Date.now()
      yield chunk
    }
    yield tail
    progress.stage = 'Waiting'
    progress.updatedAt = Date.now()
  })()
  const iterator = chunks[Symbol.asyncIterator]()
  const stream = new ReadableStream({
    async pull(controller) {
      const { value, done } = await iterator.next()
      if (done) controller.close()
      else controller.enqueue(new Uint8Array(value))
    },
    async cancel() {
      await iterator.return?.()
    },
  })
  const timeout = AbortSignal.timeout(90000)
  const response = await fetch('https://upload.giphy.com/v1/gifs', {
    method: 'POST',
    body: stream,
    headers: {
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      'Content-Length': String(head.length + size + tail.length),
    },
    duplex: 'half',
    redirect: 'error',
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  })
  const data = await response.json().catch(() => null)
  const status = response.ok ? data?.meta?.status ?? response.status : response.status
  if (status === 429) throw new UploadError('GIPHY upload limit reached. Try again later.')
  if (status === 401 || status === 403) throw new UploadError('GIPHY rejected the API key or channel permissions.')
  if (status >= 400 && status < 500) throw new UploadError('GIPHY rejected the upload. Check the GIF and metadata.')
  if (!data || (!data.data?.id && data.meta?.status == null) || status < 200 || status >= 300)
    throw new UploadError('Upload status unknown. Check GIPHY before retrying.')
  const id = data.data?.id
  return typeof id === 'string' && /^[a-zA-Z0-9_-]+$/.test(id) ? `https://giphy.com/gifs/${id}` : ''
}
