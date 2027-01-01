const common = [
  '--ignore-config',
  '--no-playlist',
  '--no-cache-dir',
  '--no-plugin-dirs',
  '--no-remote-components',
  '--no-js-runtimes',
  '--js-runtimes',
  'deno',
  '-f',
  'bv[protocol=https][ext=mp4][height<=1080]',
]

const nfTags = 'NF, NFrealmusic, Nate Feuerstein, Nathan Feuerstein, NF rapper, NF music, real music, hip hop, rap, rapper, NF reaction, reaction, HOPE, The Search, CLOUDS, emotional, relatable, mental health, overthinking, dark aesthetic'

export async function inspect(run, url) {
  const data = JSON.parse(await run('yt-dlp', [...common, '--skip-download', '-J', url]))
  if (
    data.availability !== 'public' ||
    data.live_status !== 'not_live' ||
    data.age_limit > 0 ||
    data.has_drm ||
    !(data.duration > 0)
  )
    throw Error('Only unrestricted public recordings are supported.')
  const isNF = [data.title, data.channel, data.uploader, data.uploader_id].some(
    value => typeof value === 'string' && /\b(?:nf(?:realmusic)?(?:vevo)?|(?:nate|nathan)\s+feuerstein)\b/i.test(value),
  )
  const tags = Array.isArray(data.tags) ? data.tags.filter(tag => typeof tag === 'string') : []
  return {
    duration: Math.round(data.duration * 1000),
    width: data.width,
    height: data.height,
    tags: isNF ? nfTags : [...new Set(tags.flatMap(tag => tag.split(',')).map(tag => tag.trim()).filter(Boolean))]
      .slice(0, 8).join(', '),
  }
}

export async function download(run, url, path, window, progress = {}) {
  // Keep the original media PTS, including keyframe preroll, in the container.
  let first
  await run(
    'prlimit',
    [
      '--fsize=150000000',
      '--',
      'yt-dlp',
      ...common,
      '--retries',
      '0',
      '--no-part',
      '--newline',
      '--progress-template',
      'download:loopcut %(progress.downloaded_bytes)s %(progress.total_bytes)s',
      '--fixup',
      'never',
      ...(window ? [
        '--download-sections',
        `*${window.start / 1000}-${window.end / 1000}`,
        '--downloader-args',
        'ffmpeg_o:-copyts -avoid_negative_ts disabled -use_editlist 1 -loglevel info -debug_ts -progress pipe:2',
      ] : []),
      '-o',
      path,
      url,
    ],
    (log) => {
      if (window) {
        for (const [, seconds] of log.matchAll(/demuxer -> .*?type:video .*?pkt_pts_time:([\d.-]+)\s/g)) {
          const pts = Math.round(Number(seconds) * 1000)
          first ??= pts
          const fraction = (pts - window.start) / (window.end - window.start)
          progress.fraction = Math.max(progress.fraction ?? 0, Math.min(1, fraction))
        }
        for (const [, bytes] of log.matchAll(/total_size=(\d+)\s/g)) progress.bytes = Number(bytes)
      } else {
        for (const [, bytes, total] of log.matchAll(/loopcut (\d+) (\d+|NA)\s/g)) {
          progress.bytes = Number(bytes)
          if (Number(total) > 0) {
            progress.total = Number(total)
            progress.fraction = Math.min(1, progress.bytes / progress.total)
          }
        }
      }
    },
  )
  return first
}
