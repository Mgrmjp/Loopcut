import type { Crop, Source } from '../shared'

// Compare the cropped first and last frame of each nearby cut at preview resolution.
export async function matchEnd(source: Source, crop: Crop, start: number, end: number, fps: number) {
  if (!source.preview) throw Error('Preview unavailable')
  const video = document.createElement('video')
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 48
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const frame = 1000 / fps
  function sample(ms: number) {
    return new Promise<Uint8ClampedArray>((resolve, reject) => {
      video.onerror = () => reject(Error('Preview unavailable'))
      video.onseeked = () => {
        const { videoWidth: w, videoHeight: h } = video
        ctx.drawImage(video, crop.x * w, crop.y * h, crop.w * w, crop.h * h, 0, 0, 48, 48)
        resolve(ctx.getImageData(0, 0, 48, 48).data)
      }
      video.currentTime = (ms - source.origin) / 1000
    })
  }

  video.src = source.preview
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve()
      video.onerror = () => reject(Error('Preview unavailable'))
    })
    const first = await sample(start + frame / 2)
    let best = end
    let lowest = Infinity
    for (let i = -Math.floor(fps / 2); i <= Math.floor(fps / 2); i++) {
      const cut = end + Math.round(i * frame)
      if (cut < start + 500 || cut > Math.min(source.until, start + 10000)) continue
      const last = await sample(cut - frame / 2)
      let difference = 0
      for (let j = 0; j < first.length; j++) difference += Math.abs(first[j] - last[j])
      if (difference < lowest || (difference === lowest && Math.abs(cut - end) < Math.abs(best - end))) {
        lowest = difference
        best = cut
      }
    }
    return best
  } finally {
    video.removeAttribute('src')
    video.load()
  }
}
