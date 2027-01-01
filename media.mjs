import { stat, unlink } from 'node:fs/promises'
import { edges, rates, limits, loopFrames } from './shared.ts'
import { inspect, download } from './youtube.mjs'

const sec = (ms) => (ms / 1000).toFixed(3)
const input = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,webm,gif']
const ff = ['-v', 'error', '-nostdin', '-threads', '3', '-filter_threads', '2']
async function probe(run, file) {
  const {
    streams: [stream],
    format,
  } = JSON.parse(
    await run('ffprobe', [
      '-v',
      'error',
      ...input,
      '-select_streams',
      'V:0',
      '-show_streams',
      '-show_format',
      '-of',
      'json',
      file,
    ]),
  )
  if (!stream) throw Error('No video track found.')
  return { stream, format }
}

export function sourceWindow(duration, target) {
  if (duration < 300000) return null
  const start = Math.max(0, target - 10000)
  return { start, end: Math.min(duration, start + 30000) }
}

export async function streamingSource({ run, dir, state }, source, target) {
  state.stage = 'Checking video'
  const { id, url } = source
  const { duration, width, height, tags } = source.info ?? await inspect(run, url)
  if (!Number.isSafeInteger(duration) || duration < 500)
    throw Error('Video must be at least half a second long.')
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1)
    throw Error('Could not determine video dimensions. Use a matching file.')
  if (target >= duration) throw Error('Timestamp outside video.')
  const start = Math.min(target, duration - 500)
  const window = sourceWindow(duration, start)
  return {
    dir, url,
    info: {
      id, sourceUrl: url, tags, duration, width, height, start,
      videoId: new URL(url).searchParams.get('v'),
      origin: window?.start ?? 0, until: window?.end ?? duration,
      note: target !== start ? 'Moved to the last half-second of the video.' : undefined,
    },
  }
}

export async function prepare(job, source, target) {
  const { run, dir, state } = job
  let { url, file, duration } = source
  let tags = source.info?.tags
  let first, window
  if (url) {
    duration = source.info.duration
    if (target >= duration) throw Error('Timestamp outside video.')
    window = sourceWindow(duration, target)
    file = `${dir}/clip.mp4`
    state.stage = 'Fetching clip'
    state.progress = { full: !window }
    first = await download(run, url, file, window, state.progress)
  }
  state.stage = 'Reading video'
  delete state.progress
  const { stream: s, format } = await probe(run, file)
  const length = Math.round(1000 * Number(s.duration ?? format.duration))
  if (!url) window = sourceWindow(length, target)
  if (!window || !url) duration = length
  if (!Number.isSafeInteger(duration) || duration < 500)
    throw Error('Video must be at least half a second long.')
  if (target >= duration) throw Error('Timestamp outside video.')
  const start = Math.min(target, duration - 500)
  const origin = url && window ? Math.round(Number(s.start_time) * 1000) : (window?.start ?? 0)
  if (url && window) {
    const pts = await run('ffprobe', [
      '-v',
      'error',
      ...input,
      '-select_streams',
      'V:0',
      '-read_intervals',
      '%+#12',
      '-show_entries',
      'frame=best_effort_timestamp_time',
      '-of',
      'csv=p=0',
      file,
    ])
    const decoded = Math.round(parseFloat(pts) * 1000)
    if (!Number.isSafeInteger(first) || Math.abs(first - origin) > 1 || decoded !== origin)
      throw Error('Could not verify section timing. Use the matching file.')
  }
  const until = url && window ? Math.min(duration, origin + length) : (window?.end ?? duration)
  if (
    !Number.isSafeInteger(origin) ||
    !Number.isSafeInteger(until) ||
    origin < 0 ||
    origin > start ||
    (window && origin < start - 20000) ||
    until < Math.min(duration, start + 4000)
  )
    throw Error('Could not verify section timing. Use the matching file.')
  const [a, b] = s.sample_aspect_ratio?.split(':').map(Number) ?? []
  let width = Math.round(s.width * (a / b || 1)),
    height = s.height
  if (s.side_data_list?.some((d) => Math.abs(d.rotation) % 180 === 90)) [width, height] = [height, width]
  if (!(width >= 1 && height >= 1 && width * height <= 35000000)) throw Error('Unsupported frame dimensions.')
  const display = `scale=${width}:${height},setsar=1`
  const seek = url ? 0 : origin
  const args = [...ff, ...input, '-ss', sec(seek), '-i', file, '-map', `0:${s.index}`, '-an', '-sn']
  state.stage = 'Preparing preview'
  state.progress = {}
  await run('ffmpeg', [
    ...args,
    '-progress',
    'pipe:2',
    '-t',
    sec(until - origin),
    '-vf',
    `${display},scale='min(1280,iw)':'min(900,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1`,
    '-pix_fmt',
    'yuv420p',
    '-c:v',
    'libvpx',
    '-deadline',
    'realtime',
    '-cpu-used',
    '6',
    '-b:v',
    '3M',
    '-g',
    '24',
    '-threads',
    '4',
    `${dir}/preview.webm`,
  ], (log) => {
    for (const [, us] of log.matchAll(/out_time_us=(\d+)\s/g))
      state.progress.fraction = Math.min(1, Number(us) / 1000 / (until - origin))
  })
  state.stage = 'Creating thumbnails'
  delete state.progress
  await run('ffmpeg', [
    ...ff,
    '-i',
    `${dir}/preview.webm`,
    '-vf',
    `fps=12000/${until - origin},scale=160:90:force_original_aspect_ratio=increase,crop=160:90,tile=12x1`,
    '-frames:v',
    '1',
    `${dir}/strip.jpg`,
  ])
  await stat(`${dir}/strip.jpg`)
  return {
    file,
    url,
    dir,
    display,
    index: s.index,
    seek,
    info: {
      id: source.id,
      sourceUrl: url,
      tags,
      duration,
      origin,
      until,
      width,
      height,
      start,
      note: target !== start ? 'Moved to the last half-second of the video.' : undefined,
      preview: `/sources/${source.id}/preview?v=${job.id}`,
      strip: `/sources/${source.id}/strip?v=${job.id}`,
    },
  }
}

export function valid({ start, end, crop, edge, fps, limit, pingPong = false }, source) {
  if (!source || !crop) return false
  const { x, y, w, h } = crop
  return (
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start >= source.origin &&
    end <= source.until &&
    end - start >= 500 &&
    end - start <= 10000 &&
    edges.includes(edge) &&
    rates.includes(fps) &&
    typeof pingPong === 'boolean' &&
    limits.some((n) => n * 1e6 === limit) &&
    [x, y, w, h].every(Number.isFinite) &&
    x >= 0 &&
    y >= 0 &&
    w > 0 &&
    h > 0 &&
    x + w <= 1.00000001 &&
    y + h <= 1.00000001 &&
    w * source.width >= 0.5 &&
    h * source.height >= 0.5
  )
}

export function* attempts(edge, fps, native) {
  let i = edges.indexOf(edge),
    j = rates.indexOf(fps),
    lowerRate = true
  let previous
  while (true) {
    const size = Math.min(edges[i], native)
    if (size !== previous || rates[j] !== fps) {
      previous = size
      fps = rates[j]
      yield [size, fps]
    }
    if (!i && !j) return
    if ((lowerRate && j) || !i) j--
    else i--
    lowerRate = !lowerRate
  }
}

export async function render({ run, dir, state, id }, source, options) {
  const { start, end, crop, limit, pingPong = false } = options
  const { width: W, height: H, origin } = source.info
  const w = Math.round(crop.w * W),
    h = Math.round(crop.h * H)
  const x = Math.min(W - w, Math.round(crop.x * W)),
    y = Math.min(H - h, Math.round(crop.y * H))
  const args = [...ff, ...input, '-ss', sec(source.seek + start - origin), '-i', source.file]
  const palette = `${dir}/palette.png`
  let best
  state.stage = 'Encoding'
  state.attempts = []
  for (const [edge, fps] of attempts(options.edge, options.fps, Math.max(w, h))) {
    const attempt = { edge, fps }
    state.attempts.push(attempt)
    const scale = w >= h ? `${edge}:-1` : `-1:${edge}`
    const { forward: frames, total } = loopFrames(end - start, fps, pingPong)
    // Hold the final sampled frame up to the exact cut, including on variable-rate input.
    const filter = `trim=duration=${sec(end - start)},setpts=PTS-STARTPTS,${source.display},crop=${w}:${h}:${x}:${y}:exact=1,tpad=stop_mode=clone:stop_duration=1,fps=${fps},trim=end_frame=${frames},scale=${scale}:flags=lanczos`
    await run('ffmpeg', [
      ...args,
      '-map',
      `0:${source.index}`,
      '-vf',
      `${filter},palettegen=stats_mode=diff`,
      '-frames:v',
      '1',
      '-threads',
      '1',
      palette,
    ])
    const file = `${dir}/${edge}-${fps}.gif`
    const duration = pingPong ? total * 1000 / fps : end - start
    const delay = Math.max(2, Math.round(duration / 10) - Math.round(((total - 1) * 100) / fps))
    // Reverse only the inner palette-indexed frames so each turnaround appears once.
    const bounce = pingPong
      ? `,split[f][b];[b]trim=start_frame=1:end_frame=${frames-1},reverse,setpts=PTS-STARTPTS[r];[f][r]concat=n=2:v=1:a=0,settb=1/${fps},setpts=N`
      : ''
    await run('ffmpeg', [
      ...args,
      '-i',
      palette,
      '-filter_complex_threads',
      '2',
      '-filter_complex',
      `[0:${source.index}]${filter}[v];[v][1:v]paletteuse=dither=sierra2_4a${bounce}[out]`,
      '-map',
      '[out]',
      '-an',
      '-loop',
      '0',
      '-final_delay',
      String(delay),
      file,
    ])
    await unlink(palette)
    const { stream: s } = await probe(run, file)
    if (
      s.codec_name !== 'gif' ||
      !s.width ||
      !s.height ||
      Number(s.nb_frames) !== total ||
      Math.abs(Number(s.duration) * 1000 - duration) > 11
    )
      throw Error('Invalid GIF timing or output.')
    const bytes = (attempt.bytes = (await stat(file)).size)
    const fits = !limit || bytes <= limit
    if (!best || bytes < best.result.bytes) {
      if (best) await unlink(best.file)
      const stamp = (n) =>
        `${String(Math.floor(n / 60000)).padStart(4, '0')}${String(n % 60000).padStart(5, '0')}`
      best = {
        dir,
        file,
        result: {
          pingPong,
          duration: Math.round(Number(s.duration) * 1000),
          bytes,
          fits,
          width: s.width,
          height: s.height,
          fps,
          url: `/renders/${id}.gif`,
          filename: `clip-${stamp(start)}-${stamp(end)}${pingPong ? '-ping-pong' : ''}.gif`,
        },
      }
    } else await unlink(file)
    if (fits) break
  }
  return best
}
