<script setup lang="ts">
import { computed, ref, onMounted, watch } from 'vue'
import {
  Keyboard,
  Upload,
  SlidersHorizontal,
  RotateCcw,
  Play,
  Pause,
  StepBack,
  StepForward,
  Repeat2,
  Film,
  Download,
  ArrowRight,
  ChevronsLeftRight,
  ArrowLeftToLine as Bracket,
  LoaderCircle,
  X,
  FileVideo,
} from 'lucide-vue-next'
import { youtube, edges, rates, limits, loopFrames, type Crop, type Result, type Source, type GiphySettings, type UploadProgress } from '../shared'
import CropBox from './Crop.vue'
import Timeline from './Timeline.vue'
import YouTubePreview from './YouTubePreview.vue'
import GiphyInfo from './GiphyInfo.vue'
import { matchEnd } from './match'

const link = ref(''),
  picker = ref<HTMLInputElement>(),
  help = ref<HTMLDialogElement>()
const source = ref<Source>(),
  stream = ref<InstanceType<typeof YouTubePreview>>(),
  video = ref<HTMLVideoElement>(),
  timeline = ref<InstanceType<typeof Timeline>>()
const start = ref(0),
  end = ref(0),
  time = ref(0),
  playing = ref(false)
const edge = ref(480),
  fps = ref(15),
  limit = ref(0),
  ratio = ref('Original')
const ratios: Record<string, number> = { Original: 0, Square: 1, '16:9': 16 / 9, '9:16': 9 / 16, Free: 0 }
const crop = ref<Crop>({ x: 0, y: 0, w: 1, h: 1 })
const stage = ref(''),
  error = ref(''),
  note = ref(''),
  review = ref(false),
  result = ref<Result>()
const cancellable = ref(false)
const progress = ref<{ full?: boolean; bytes?: number; total?: number; fraction?: number }>()
const attempts = ref<{ edge: number; fps: number; bytes?: number }[]>([])
const name = ref('Sample clip'),
  dragging = ref(false),
  outside = ref(false)
const tags = ref('')
const sourceUrl = ref('')
const giphy = ref<GiphySettings>()
const savingKey = ref(false)
async function updateKey(key: string | null) {
  savingKey.value = true
  uploadError.value = ''
  try {
    giphy.value = await api('/giphy/key', key === null ? undefined : { key }, key === null ? 'DELETE' : 'POST')
    return true
  } catch (e) {
    uploadError.value = (e as Error).message
    return false
  } finally {
    savingKey.value = false
  }
}
const uploading = ref(false)
const uploadError = ref('')
const uploadProgress = ref<UploadProgress>()
async function upload(key: string) {
  const gif = result.value
  if (!gif || uploading.value || gif.giphyUrl !== undefined) return
  if (!confirm('Upload this GIF, tags and source URL to GIPHY? It may be public. Confirm you have permission to share it.')) return
  uploading.value = true
  uploadError.value = ''
  uploadProgress.value = {
    stage: 'Starting', bytes: 0, total: gif.bytes, fraction: 0, startedAt: Date.now(),
  }
  try {
    if (!giphy.value?.configured && !(await updateKey(key))) return
    const response = await api('/giphy/uploads', { url: gif.url, tags: tags.value, sourceUrl: sourceUrl.value.trim() })
    if (response.url !== undefined) {
      gif.giphyUrl = response.url
      return
    }
    while (uploading.value) {
      const state: UploadProgress = await api(`/giphy/uploads/${response.id}`)
      uploadProgress.value = state
      if (state.error) throw Error(state.error)
      if (state.result) {
        gif.giphyUrl = state.result.url
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  } catch (e) {
    uploadError.value = (e as Error).message
  } finally {
    uploading.value = false
    uploadProgress.value = undefined
  }
}
let token = '',
  direct = false,
  demo: Source,
  job = '',
  revision = 0,
  file: File | undefined
const checking = ref(false)
const pingPong = ref(false)
const supportsPingPong = ref(false)
const frames = computed(() => loopFrames(end.value - start.value, fps.value, pingPong.value))
let playbackStart = 0
let pausedPhase = 0
const previousEnd = ref<number>()
const loopStart = computed(() => checking.value && end.value - start.value > 1000 ? end.value - 500 : start.value)
const size = (n: number) => (n / 1e6).toFixed(2) + ' MB'
const timestamp = computed(
  () =>
    `${String(Math.floor(time.value / 60000)).padStart(2, '0')}:${((time.value % 60000) / 1000).toFixed(3).padStart(6, '0')}`,
)
function resetCrop(key = 'Original') {
  const s = source.value!
  ratio.value = key
  const r = ratios[key] ? (ratios[key] * s.height) / s.width : 1
  const w = Math.min(1, r),
    h = Math.min(1, 1 / r)
  crop.value = { x: (1 - w) / 2, y: (1 - h) / 2, w, h }
}
function defaults() {
  pingPong.value = false
  resetCrop()
  edge.value = 480
  fps.value = 15
  limit.value = 0
}
async function api(path: string, body?: object, method = body ? 'POST' : 'GET') {
  const form = body instanceof FormData
  const response = await fetch(path, {
    method,
    headers: { 'x-session': token, ...(body && !form ? { 'Content-Type': 'application/json' } : {}) },
    body: form ? body : JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw Error(data.error || 'Session unavailable. Reload the page.')
  return data
}
function open(s: Source, title?: string) {
  checking.value = false
  previousEnd.value = undefined
  const length = title ? 4000 : end.value - start.value
  source.value = s
  start.value = time.value = s.start
  end.value = Math.min(s.until, s.start + length)
  note.value = s.note || ''
  if (title) {
    const sample = s.id === demo.id
    tags.value = sample ? 'sunset, mountains, lake, birds, landscape' : s.tags || ''
    sourceUrl.value = sample ? '' : s.sourceUrl || youtube(link.value)?.url || ''
    name.value = title
    result.value = undefined
    defaults()
  }
}
async function run(path: string, body: object, title?: string) {
  if (stage.value) return
  const rev = ++revision
  error.value = note.value = ''
  outside.value = false
  attempts.value = []
  progress.value = undefined
  stage.value = body instanceof FormData ? 'Uploading file' : 'Preparing'
  try {
    job = (await api(path, body)).id
    cancellable.value = true
    while (rev === revision) {
      const state = await api('/jobs/' + job)
      if (rev !== revision) return
      stage.value = state.stage
      progress.value = state.progress
      attempts.value = state.attempts || []
      if (state.error) throw Error(state.error)
      if (state.result) {
        if (path === '/renders') {
          if (state.source) source.value = state.source
          result.value = state.result
          review.value = true
          pause()
        } else open(state.result, title)
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
  } catch (e) {
    if (rev === revision) {
      error.value = (e as Error).message
      outside.value = error.value === 'Timestamp outside video.'
    }
  } finally {
    if (rev === revision) {
      stage.value = job = ''
      cancellable.value = false
    }
  }
}
async function cancel() {
  cancellable.value = false
  revision++
  try {
    await api('/jobs/' + job, undefined, 'DELETE')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    stage.value = job = ''
  }
}
function load(input?: File, zero = false) {
  if (stage.value) return
  file = input
  outside.value = false
  note.value = error.value = ''
  const parsed = youtube(link.value)
  const ms = zero ? 0 : parsed?.start || 0
  if (input) {
    if (!/\.(mp4|mov|webm)$/i.test(input.name)) {
      error.value = 'Choose an MP4, MOV or WebM file.'
      return
    }
    const form = new FormData()
    form.append('file', input)
    return run('/sources?start=' + ms, form, input.name)
  }
  if (!parsed) {
    error.value = 'Enter a YouTube watch, Shorts or youtu.be HTTPS link.'
    return
  }
  if (!direct) {
    error.value = 'Direct import is disabled. Upload the matching file to use the link timestamp.'
    return
  }
  if (confirm('Do you have permission to access this video automatically and reuse it? The preview streams from YouTube. Loopcut downloads the video only when you make a GIF.'))
    run('/sources', { url: parsed.url, start: ms }, 'YouTube clip')
}
function make() {
  if (source.value?.videoId) pause()
  run('/renders', {
    source: source.value!.id,
    start: start.value,
    end: end.value,
    crop: crop.value,
    edge: edge.value,
    fps: fps.value,
    pingPong: pingPong.value,
    limit: limit.value * 1e6,
  })
}
async function clear() {
  await api('/sources/' + source.value!.id, undefined, 'DELETE')
  link.value = error.value = ''
  file = undefined
  outside.value = false
  open(demo, 'Sample clip')
}
function showFrame(n: number) {
  time.value = n
  if (stream.value) stream.value.seek(n)
  else if (video.value) video.value.currentTime = (n - source.value!.origin) / 1000
}
function seek(n: number) {
  pausedPhase = n - start.value
  playbackStart = performance.now() - pausedPhase
  showFrame(n)
}
watch([pingPong, fps], ([enabled], [wasEnabled]) => {
  if (!video.value || (!enabled && !wasEnabled)) return
  checking.value = false
  video.value.pause()
  seek(start.value)
  if (playing.value) play()
})
function trim(a: number, b: number) {
  previousEnd.value = undefined
  start.value = a
  end.value = b
  seek(pingPong.value ? a : loopStart.value)
}
function play() {
  if (stream.value) return stream.value.play()
  if (pingPong.value) {
    playbackStart = performance.now() - pausedPhase
    playing.value = true
    return
  }
  video.value?.play().catch((e) => {
    if (e.name !== 'AbortError') error.value = 'Press play to start preview.'
  })
}
function pause() {
  stream.value?.pause()
  if (pingPong.value) pausedPhase = performance.now() - playbackStart
  playing.value = false
  video.value?.pause()
}
function toggle() {
  if (playing.value) pause()
  else play()
}
function step(ms: number) {
  pause()
  checking.value = false
  seek(Math.min(end.value - 1, Math.max(start.value, time.value + ms)))
}
function check() {
  checking.value = !checking.value
  seek(pingPong.value ? start.value : loopStart.value)
  play()
}
async function match() {
  if (stage.value || !source.value) return
  stage.value = 'Matching loop frames'
  attempts.value = []
  progress.value = undefined
  error.value = note.value = ''
  try {
    const cut = await matchEnd(source.value, crop.value, start.value, end.value, fps.value)
    previousEnd.value = end.value
    end.value = cut
    checking.value = true
    seek(loopStart.value)
    play()
  } catch {
    error.value = 'Could not compare frames. Adjust the Out point manually.'
  } finally {
    stage.value = ''
  }
}
// Native video playback cannot reliably run backwards. Seek at the requested GIF frame rate.
function bouncePreview() {
  const { forward, total } = frames.value
  const half = Math.round(fps.value / 2)
  const skip = checking.value ? Math.max(0, forward - 2 * half) : 0
  const cycle = total - 2 * skip
  const index = Math.floor(Math.max(0, performance.now() - playbackStart) * fps.value / 1000) % cycle
  const frame = Math.min(index, cycle - index)
  const ms = start.value + Math.round((frame + (frame >= half ? skip : 0)) * 1000 / fps.value)
  if (ms !== time.value) showFrame(ms)
}
function loop() {
  const v = video.value
  if (v && playing.value && !v.seeking && pingPong.value) {
    bouncePreview()
  } else if (v && playing.value && !v.seeking) {
    time.value = source.value!.origin + Math.round(v.currentTime * 1000)
    if (time.value >= end.value || v.ended) {
      seek(start.value)
      if (v.paused) play()
    } else if (checking.value && time.value >= start.value + 500 && time.value < loopStart.value) {
      seek(loopStart.value)
    }
  }
  requestAnimationFrame(loop)
}
function shortcut(e: KeyboardEvent) {
  if (
    !source.value ||
    stage.value ||
    review.value ||
    help.value?.open ||
    (e.target as HTMLElement).matches('input,textarea,select') ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey
  )
    return
  switch (e.key.toLowerCase()) {
    case ' ':
      if (
        (e.target as HTMLElement).matches('button') &&
        e.target === document.querySelector(':focus-visible')
      )
        return
      toggle()
      break
    case 'arrowleft':
    case 'arrowright': {
      const delta = e.key === 'ArrowLeft' ? -100 : 100
      if (e.shiftKey) timeline.value?.move(start.value + delta)
      else step(delta)
      break
    }
    case 'i':
      timeline.value?.set('in', time.value)
      break
    case 'o':
      timeline.value?.set('out', time.value)
      break
    case 'l':
      if (!e.repeat) check()
      break
    default:
      return
  }
  e.preventDefault()
}
onMounted(async () => {
  try {
    const session = await api('/session')
    token = session.token
    direct = session.direct
    supportsPingPong.value = session.pingPong === true
    giphy.value = session.giphy
    demo = session.demo
    open(session.current, session.current.id === demo.id ? 'Sample clip' : 'Local clip')
    result.value = session.result
    window.addEventListener('keydown', shortcut)
    loop()
  } catch {
    error.value = 'Could not connect to the local service.'
  }
})
</script>
<template>
  <header>
    <div class="wrap row">
      <h1 class="row">
        <svg viewBox="0 0 36 36" class="logo">
          <rect
            x="2"
            y="7"
            width="25"
            height="25"
            rx="7"
            transform="rotate(-10 14 19)"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
          />
          <rect
            x="7"
            y="3"
            width="28"
            height="28"
            rx="7"
            fill="currentColor"
            stroke="#101114"
            stroke-width="2"
          />
          <path d="M17 10.5v13L27 17Z" fill="#101114" /></svg
        >Loopcut
      </h1>
      <span class="subtitle">YouTube to GIF</span>
      <span class="local row"><i /> Local session</span>
      <button class="shortcuts" @click="help?.showModal()"><Keyboard /><span>Shortcuts</span></button>
    </div>
  </header>
  <main
    class="wrap"
    @dragover.prevent="dragging = true"
    @dragleave.self="dragging = false"
    @drop.prevent="
      dragging = false;
      if (!review) load($event.dataTransfer?.files[0])
    "
  >
    <div v-if="dragging" class="drop" @dragleave="dragging = false">Drop a video here</div>
    <form v-if="!review" class="row source" @submit.prevent="load()">
      <label class="row url"
        ><svg viewBox="0 0 28 20">
          <rect width="28" height="20" rx="6" fill="#ff394b" />
          <path d="M11 5.5v9l8-4.5Z" fill="white" />
        </svg>
        <input
          aria-label="YouTube URL"
          v-model="link"
          placeholder="Paste a YouTube link…"
          :disabled="!!stage"
        />
      </label>
      <button class="primary" :disabled="!!stage">Load clip <ArrowRight /></button>
      <span>or</span>
      <button type="button" class="upload" @click="picker?.click()" :disabled="!!stage">
        <Upload /> Upload file
      </button>
      <input
        hidden
        ref="picker"
        type="file"
        accept=".mov,.mp4,.webm"
        @change="
          load(picker?.files?.[0]);
          picker!.value = ''
        "
      />
    </form>
    <p v-if="error || note" role="alert">
      {{ error || note }} <button v-if="outside" @click="load(file, true)">Start at zero</button
      ><button @click="error = note = ''" aria-label="Dismiss"><X /></button>
    </p>
    <section v-if="review && result" class="review panel">
      <h2>{{ result.fits ? 'GIF preview' : 'Over size limit · smallest GIF' }}</h2>
      <img :src="result.url" alt="Encoded GIF" />
      <div>
        {{ result.width }} × {{ result.height }} px · {{ result.fps }} fps ·
        {{ result.bytes.toLocaleString() }} bytes · Loops forever
        <template v-if="result.pingPong"> · Forward + backward · {{ result.duration / 1000 }} s</template>
      </div>
      <div class="row">
        <a class="primary" :href="result.url" :download="result.filename"
          ><Download /> {{ result.fits ? 'Download GIF' : 'Download anyway' }}</a
        >
        <button
          :disabled="uploading || savingKey"
          @click="
            review = false;
            uploadError = '';
            play()
          "
        >
          {{ result.fits ? 'Edit again' : 'Shorten clip' }}
        </button>
      </div>
      <GiphyInfo v-model:tags="tags" v-model:source-url="sourceUrl" :giphy="giphy"
        :uploaded="result.giphyUrl" :busy="uploading" :saving="savingKey" :error="uploadError"
        :progress="uploadProgress" @upload="upload" @key-change="updateKey"/>
    </section>
    <div v-if="source" v-show="!review" class="editor" :inert="!!stage">
      <section class="player panel">
        <div class="screen">
          <YouTubePreview v-if="source.videoId" :key="source.id + ':' + source.origin" ref="stream"
            :id="source.videoId" :start="start" :end="end" :checking="checking"
            @playing="playing = $event" @time="time = $event"
            @error="error = 'YouTube preview unavailable. You can still set times or upload a matching file.'"/>
          <div v-else
            class="frame"
            :style="{
              aspectRatio: `${source.width}/${source.height}`,
              width: `min(100%, ${(source.width / source.height) * 100}cqh)`,
            }"
          >
            <video
              ref="video"
              muted
              playsinline
              preload="auto"
              :src="source.preview"
              @loadedmetadata="seek(start); if (!review) play()"
              @play="playing = true"
              @pause="!pingPong && (playing = video?.ended || false)"
              @error="error = 'Video preview unavailable. Reload the clip.'"
            />
            <CropBox v-model="crop" :free="ratio === 'Free'" />
          </div>
          <span v-if="!source.videoId" class="tag row"><Film /> {{ checking ? (pingPong ? 'Loop preview · Turns' : 'Loop preview · End → Start') : 'Video preview' }}</span>
          <button v-if="!source.videoId && source.id !== demo.id" class="tag filename" @click="clear">
            <FileVideo />{{ name.slice(0, 25) }}<X />
          </button>
          <span v-else-if="!source.videoId" class="tag filename">Sample clip</span>
        </div>
        <div class="controls row">
          <span>{{ timestamp }}</span>
          <div class="row transport">
            <button title="Set in (I)" aria-label="Set in" @click="timeline?.set('in', time)">
              <Bracket />
            </button>
            <button title="Back 100 ms" aria-label="Back 100 ms" @click="step(-100)"><StepBack /></button>
            <button class="play" :aria-label="playing ? 'Pause' : 'Play'" @click="toggle">
              <Pause v-if="playing" /><Play v-else />
            </button>
            <button title="Forward 100 ms" aria-label="Forward 100 ms" @click="step(100)">
              <StepForward />
            </button>
            <button title="Set out (O)" aria-label="Set out" @click="timeline?.set('out', time)">
              <Bracket style="transform: rotate(180deg)" />
            </button>
          </div>
          <button @click="check" :aria-pressed="checking" aria-label="Check loop"
            title="Repeat the last and first half-second (L)"><Repeat2 /><span>{{ checking ? 'Full clip' : 'Check loop' }}</span></button>
        </div>
        <div v-if="source.videoId" class="row loop-tools">
          <span>Streaming from YouTube · {{ pingPong ? 'Reverse playback applies on export' : 'Downloads on Make GIF' }}</span>
          <button @click="clear" aria-label="Remove YouTube clip"><X/></button>
        </div>
        <div v-else class="row loop-tools">
          <span v-if="pingPong">Forward + backward · {{ (frames.total / fps).toFixed(2) }} s per loop</span>
          <span role="status" v-else-if="previousEnd !== undefined">
            {{ previousEnd === end ? 'No closer match' : `Out ${end > previousEnd ? '+' : ''}${end - previousEnd} ms` }}
          </span>
          <span v-else>GIF loops forever</span>
          <button v-if="!pingPong && previousEnd !== undefined && previousEnd !== end" @click="trim(start, previousEnd)">
            <RotateCcw /> Undo
          </button>
          <button v-else-if="!pingPong" @click="match" title="Find a closer match within half a second of the Out point">
            <Repeat2 /> Match ends
          </button>
        </div>
      </section>
      <aside class="panel">
        <div class="row heading">
          <h2><SlidersHorizontal /> Export settings</h2>
          <button @click="defaults"><RotateCcw /> Reset</button>
        </div>
        <div class="setting">
          Crop
          <div class="options ratios">
            <button
              v-for="(_, key) in ratios"
              :key="key"
              :aria-pressed="ratio === key"
              @click="resetCrop(key)"
            >
              <ChevronsLeftRight v-if="key === 'Free'" /><i
                v-else
                :class="'ratio' + key.replace(':', '')"
              />{{ key }}
            </button>
          </div>
          <template v-if="source.videoId">
            <div class="frame crop-map" :style="{aspectRatio: `${source.width}/${source.height}`, width: `min(100%, ${180*source.width/source.height}px)`}">
              <CropBox v-model="crop" :free="ratio==='Free'"/>
            </div>
            <small>Drag to position the crop. Check the exact frame after export.</small>
          </template>
        </div>
        <div v-if="supportsPingPong" class="setting">
          Loop direction
          <div class="options">
            <button :aria-pressed="!pingPong" @click="pingPong = false">Forward</button>
            <button style="flex: 1.65" :aria-pressed="pingPong" @click="pingPong = true">Forward + backward</button>
          </div>
        </div>
        <div class="setting">
          Longest edge
          <div class="options">
            <button v-for="n in edges" :key="n" :aria-pressed="edge === n" @click="edge = n">
              {{ n }} px
            </button>
          </div>
        </div>
        <div class="setting">
          Frame rate
          <div class="options">
            <button v-for="n in rates" :key="n" :aria-pressed="fps === n" @click="fps = n">
              {{ n }} fps
            </button>
          </div>
        </div>
        <div class="setting">
          Size limit
          <div class="options">
            <button v-for="n in limits" :key="n" :aria-pressed="limit === n" @click="limit = n">
              {{ n ? n + ' MB' : 'Off' }}
            </button>
          </div>
        </div>
        <button
          v-if="result"
          @click="
            review = true;
            pause()
          "
        >
          Previous GIF · {{ size(result.bytes) }}
        </button>
        <div class="action">
          <button class="primary" @click="make"><Film /> Make GIF</button>
        </div>
      </aside>
      <Timeline
        ref="timeline"
        :source="source"
        :start="start"
        :end="end"
        :time="time"
        @trim="trim"
        @seek="
          checking = false;
          pause();
          seek($event)
        "
        @jump="run(`/sources/${source.id}/windows`, { start: $event })"
      />
    </div>
    <div v-if="stage" class="overlay">
      <div class="panel busy" role="status">
        <h2><LoaderCircle /> {{ stage }}
          <span v-if="progress?.fraction != null">{{ Math.floor(progress.fraction * 100) }}%</span>
        </h2>
        <progress v-if="progress?.fraction != null" :aria-label="stage" :value="progress.fraction" max="1"/>
        <progress v-else-if="!attempts.length" :aria-label="stage"/>
        <div v-if="progress?.full != null" class="transfer">
          {{ progress.full ? 'Full video' : 'Video section' }}
          <template v-if="progress.bytes != null">
            · {{ size(progress.bytes) }}<template v-if="progress.total"> of {{ size(progress.total) }}</template>
          </template>
          <template v-else-if="progress.fraction == null"> · Waiting for data…</template>
        </div>
        <div v-for="a in attempts" :key="a.edge + '-' + a.fps">
          {{ a.edge }} px · {{ a.fps }} fps · {{ a.bytes ? size(a.bytes) : 'Encoding…' }}
        </div>
        <button v-if="cancellable" @click="cancel">Cancel</button>
      </div>
    </div>
  </main>
  <dialog ref="help" class="panel">
    <div class="row heading">
      <h2><Keyboard /> Shortcuts</h2>
      <button aria-label="Close" @click="help?.close()"><X /></button>
    </div>
    <div
      v-for="(label, key) in {
        Space: 'Play / pause',
        '← →': 'Move playhead 100 ms',
        'Shift + ← →': 'Move selection 100 ms',
        I: 'Set in point',
        O: 'Set out point',
        L: 'Toggle loop check',
      }"
      :key="key"
      class="row"
    >
      <kbd>{{ key }}</kbd
      >{{ label }}
    </div>
  </dialog>
</template>
