export function youtube(text: string) {
  let url
  try {
    url = new URL(text.trim())
  } catch {
    return
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return
  const { hostname, pathname, searchParams: params } = url
  let id
  if (hostname === 'youtu.be') id = pathname.slice(1)
  else if (['www.youtube.com', 'youtube.com', 'm.youtube.com'].includes(hostname))
    id = pathname === '/watch' ? params.get('v') : pathname.match(/^\/shorts\/([^/]+)$/)?.[1]
  if (!id || !/^[\w-]{11}$/.test(id)) return
  const t = params.get('t')?.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/)
  const start = params.get('start') || ''
  const seconds = t?.[0]
    ? Number(t[1] || 0) * 3600 + Number(t[2] || 0) * 60 + Number(t[3] || 0)
    : /^\d+$/.test(start)
      ? Number(start)
      : 0
  if (!Number.isSafeInteger(seconds * 1000)) return
  return { url: `https://www.youtube.com/watch?v=${id}`, start: seconds * 1000 }
}

export const edges = [320, 480, 640]
export const rates = [10, 12, 15, 20]
export const limits = [0, 2, 5, 10]
export type GiphySettings = { configured: boolean; managed: boolean; channel?: string }
export type UploadProgress = {
  stage: 'Starting' | 'Sending' | 'Waiting' | 'Done' | 'Error'
  bytes: number
  total: number
  fraction?: number
  startedAt: number
  updatedAt?: number
  error?: string
  result?: { url: string }
}
export function loopFrames(ms: number, fps: number, pingPong: boolean) {
  const forward = Math.round(ms * fps / 1000)
  return { forward, total: pingPong ? 2 * forward - 2 : forward }
}
export type Crop = { x: number; y: number; w: number; h: number }
export type Source = {
  sourceUrl?: string
  tags?: string
  id: string
  duration: number
  origin: number
  until: number
  start: number
  width: number
  height: number
  videoId?: string
  preview?: string
  strip?: string
  note?: string
}
export type Result = {
  giphyUrl?: string
  pingPong: boolean
  duration: number
  url: string
  filename: string
  bytes: number
  width: number
  height: number
  fps: number
  fits: boolean
}
