import { test } from 'node:test'
import assert from 'node:assert/strict'
import { youtube, loopFrames } from './shared.ts'
import { attempts, sourceWindow, streamingSource, valid } from './media.mjs'
import { download, inspect } from './youtube.mjs'
import { uploadGif } from './giphy.mjs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

test('GIPHY upload streams the GIF and reports measured sending progress before waiting', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'loopcut-giphy-'))
  const oldFetch = globalThis.fetch, oldKey = process.env.GIPHY_API_KEY
  try {
    process.env.GIPHY_API_KEY = 'test-key'
    const name = 'clip.gif', bytes = 200_000
    const file = join(dir, name)
    await writeFile(file, Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(bytes - 6, 7)]))
    const progress = {}, samples = []
    globalThis.fetch = async (url, options) => {
      assert.equal(url, 'https://upload.giphy.com/v1/gifs')
      assert.equal(options.duplex, 'half')
      assert.match(options.headers['Content-Type'], /^multipart\/form-data; boundary=/)
      const reader = options.body.getReader(), chunks = []
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        chunks.push(Buffer.from(value))
        if (progress.stage === 'Sending') samples.push(progress.fraction)
        await delay(3)
      }
      const body = Buffer.concat(chunks)
      assert.equal(Number(options.headers['Content-Length']), body.length)
      assert.ok(body.includes('name="api_key"\r\n\r\ntest-key'))
      assert.ok(body.includes('name="tags"\r\n\r\nsunset, lake'))
      assert.ok(body.includes(`filename="${name}"`))
      assert.ok(body.includes('GIF89a'))
      await delay(20)
      return Response.json({ data: { id: 'fixture' }, meta: { status: 200 } })
    }
    const output = { file, result: { bytes, filename: name, url: '/renders/x.gif' } }
    const url = await uploadGif(output, { tags: 'sunset, lake', sourceUrl: 'https://example.com/source' }, progress)
    assert.equal(url, 'https://giphy.com/gifs/fixture')
    assert.ok(samples.some(n => n > 0 && n < 1))
    assert.equal(progress.stage, 'Waiting')
    assert.equal(progress.bytes, bytes)
    assert.equal(progress.fraction, 1)
  } finally {
    globalThis.fetch = oldFetch
    if (oldKey === undefined) delete process.env.GIPHY_API_KEY
    else process.env.GIPHY_API_KEY = oldKey
    await rm(dir, { recursive: true, force: true })
  }
})

test('GIPHY upload rejects unsafe attribution and oversized GIFs before transfer', async () => {
  const output = { result: { bytes: 100000001 } }
  const info = { key: 'test', tags: 'sunset', sourceUrl: '' }
  await assert.rejects(uploadGif(output, { ...info, sourceUrl: 'file:///video.mp4' }), /source URL/)
  await assert.rejects(uploadGif(output, info), /100 MB/)
})

test('import keeps editable comma-separated tags from video metadata', async () => {
  const run = async () => JSON.stringify({
    availability: 'public', live_status: 'not_live', duration: 12,
    width: 1280, height: 720, tags: ['sunset', 'lake, birds', ' sunset ', null],
  })
  assert.deepEqual(await inspect(run, 'fixture'), { duration: 12000, width: 1280, height: 720, tags: 'sunset, lake, birds' })
})

test('YouTube editing only inspects metadata, even after jumping to another window', async () => {
  let calls = 0
  const job = { state: {}, run: async (name, args) => {
    calls++
    assert.equal(name, 'yt-dlp')
    assert.ok(args.includes('--skip-download'))
    return JSON.stringify({ availability: 'public', live_status: 'not_live', duration: 420, width: 1280, height: 720 })
  }}
  const input = { id: 'test', url: 'https://www.youtube.com/watch?v=abcdefghijk' }
  const { info } = await streamingSource(job, input, 83000)
  assert.equal(info.videoId, 'abcdefghijk')
  assert.equal(info.start, 83000)
  const next = await streamingSource(job, { ...input, info }, 120000)
  assert.equal(next.info.origin, 110000)
  assert.equal(calls, 1)
})

test('NF title or channel selects the full preset without matching unrelated names', async () => {
  const tagsFor = async metadata => (await inspect(async () => JSON.stringify({
    availability: 'public', live_status: 'not_live', duration: 12, tags: ['original'], ...metadata,
  }), 'fixture')).tags
  const preset = await tagsFor({ title: 'NF - HOPE' })
  assert.equal(preset.split(', ').length, 20)
  assert.ok(preset.startsWith('NF, NFrealmusic, Nate Feuerstein, Nathan Feuerstein, '))
  assert.ok(preset.endsWith('overthinking, dark aesthetic'))
  assert.equal(await tagsFor({ channel: 'NFrealmusic' }), preset)
  assert.equal(await tagsFor({ uploader_id: '@nfrealmusic' }), preset)
  assert.equal(await tagsFor({ title: 'NFL highlights', channel: 'Info' }), 'original')
})

test('download reports measured bytes and section timestamps without counting preroll', async () => {
  const progress = {}
  const full = async (_, args, log) => {
    log('loopcut 100 NA\n')
    assert.deepEqual(progress, { bytes: 100 })
    log('loopcut 250 1000\n')
  }
  await download(full, 'fixture', 'clip.mp4', null, progress)
  assert.deepEqual(progress, { bytes: 250, total: 1000, fraction: 0.25 })

  const section = {}
  const part = async (_, args, log) => {
    for (const pts of [28, 45, 44]) log(`demuxer -> type:video pkt_pts_time:${pts}\n`)
    log('total_size=1024\n')
  }
  const first = await download(part, 'fixture', 'clip.mp4', { start: 30000, end: 60000 }, section)
  assert.equal(first, 28000)
  assert.deepEqual(section, { bytes: 1024, fraction: 0.5 })
})

test('only videos under five minutes download in full, even with a late timestamp', async () => {
  let args
  const run = async (_, options) => { args = options }
  const short = sourceWindow(299999, 245000)
  assert.equal(short, null)
  await download(run, 'fixture', 'clip.mp4', short)
  assert.ok(!args.includes('--download-sections'))
  assert.ok(args.includes('--fsize=150000000'))
  const long = sourceWindow(300000, 245000)
  assert.deepEqual(long, { start: 235000, end: 265000 })
  await download(run, 'fixture', 'clip.mp4', long)
  assert.equal(args[args.indexOf('--download-sections') + 1], '*235-265')
})

test('links preserve timestamps and only single video IDs', () => {
  const url = 'https://www.youtube.com/watch?v=abcdefghijk'
  for (const link of [
    url + '&t=83s&list=xyz&start=4',
    'https://youtu.be/abcdefghijk?t=1m23s',
    'https://youtube.com/shorts/abcdefghijk?t=83',
    url + '&t=oops&start=83',
  ])
    assert.deepEqual(youtube(link), { url, start: 83000 })
  for (const link of [
    url.replace('https', 'http'),
    url.replace('.com', '.com.fake'),
    url + 'x',
    'https://youtube.com/playlist?list=xyz',
    'https://x@youtu.be/abcdefghijk',
  ])
    assert.equal(youtube(link), undefined)
})

test('retry order honours native dimensions and skips duplicates', () => {
  assert.deepEqual(
    [...attempts(480, 15, 720)],
    [
      [480, 15],
      [480, 12],
      [320, 12],
      [320, 10],
    ],
  )
  assert.deepEqual(
    [...attempts(640, 15, 160)],
    [
      [160, 15],
      [160, 12],
      [160, 10],
    ],
  )
})

test('forward plus backward omits both duplicate turnaround frames', () => {
  assert.deepEqual(loopFrames(4000, 15, false), { forward: 60, total: 60 })
  assert.deepEqual(loopFrames(4000, 15, true), { forward: 60, total: 118 })
  assert.deepEqual(loopFrames(500, 10, true), { forward: 5, total: 8 })
})

test('reject invalid render parameters before spawning tools', () => {
  const source = { origin: 5000, until: 25000, width: 640, height: 480 }
  const crop = { x: 0, y: 0, w: 1, h: 1 }
  const options = { start: 5000, end: 9000, crop, edge: 480, fps: 15, limit: 5000000 }
  assert.ok(valid(options, source))
  assert.ok(valid({ ...options, pingPong: true }, source))
  for (const change of [
    { start: 4999 },
    { end: 5499 },
    { end: 15001 },
    { fps: '15' },
    { pingPong: 'false' },
    { edge: 640.1 },
    { limit: 5 },
    { crop: { ...crop, x: 0.1 } },
    { crop: { ...crop, h: 0 } },
  ])
    assert.ok(!valid({ ...options, ...change }, source))
})
