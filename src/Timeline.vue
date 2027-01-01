<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Scissors, ChevronLeft, ChevronRight, Clock3, ZoomIn, ZoomOut, Minus, Plus, GripVertical } from 'lucide-vue-next'
import type { Source } from '../shared'
const props = defineProps<{ source: Source; start: number; end: number; time: number }>()
const emit = defineEmits<{ trim: [start: number, end: number]; seek: [ms: number]; jump: [ms: number] }>()
const strip = ref<HTMLElement>()
const span = computed(() => props.source.until - props.source.origin)
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
const length = computed(() => props.end - props.start)
const zoom = ref(1)
const maxZoom = computed(() => Math.max(1, Math.floor(10 * span.value / (length.value * 1.15)) / 10))
const visible = computed(() => Math.ceil(span.value / zoom.value))
const left = ref(props.source.origin)
const percent = (ms: number) => ((ms - left.value) * 100) / visible.value + '%'
function center() {
  left.value = clamp(Math.round((props.start + props.end - visible.value) / 2),
    props.source.origin, props.source.until - visible.value)
}
watch(() => props.source, () => {
  zoom.value = 1
  center()
})
watch(zoom, center)
watch([() => props.start, () => props.end], () => {
  zoom.value = Math.min(zoom.value, maxZoom.value)
  left.value = clamp(left.value, props.end - visible.value, props.start)
})
const frames = ref<HTMLCanvasElement>()
// Sample the muted local preview after zooming or panning settles.
watch([left, visible, () => props.source.preview], (_, __, cleanup) => {
  if (zoom.value === 1 || !props.source.preview) return
  const preview = props.source.preview
  const video = document.createElement('video')
  const canvas = document.createElement('canvas')
  canvas.width = 12 * 160
  canvas.height = 90
  const ctx = canvas.getContext('2d')!
  let i = 0
  function sample() {
    video.currentTime = (left.value - props.source.origin + (i + 0.5) * visible.value / 12) / 1000
  }
  video.onloadedmetadata = sample
  video.onseeked = () => {
    const scale = Math.max(160 / video.videoWidth, 90 / video.videoHeight)
    const w = 160 / scale, h = 90 / scale
    ctx.drawImage(video, (video.videoWidth - w) / 2, (video.videoHeight - h) / 2, w, h, i * 160, 0, 160, 90)
    if (++i < 12) sample()
    else frames.value?.getContext('2d')?.drawImage(canvas, 0, 0)
  }
  const timer = setTimeout(() => { video.src = preview }, 150)
  cleanup(() => {
    clearTimeout(timer)
    video.onloadedmetadata = video.onseeked = null
    video.removeAttribute('src')
    video.load()
  })
})
const pad = (n: number) => String(n).padStart(2, '0')
function stamp(n: number) {
  return `${pad(Math.floor(n / 60000))}:${pad(Math.floor(n / 1000) % 60)}.${String(n % 1000).padStart(3, '0')}`
}
function move(n: number) {
  const a = clamp(n, 0, props.source.duration - length.value)
  if (a < props.source.origin || a + length.value > props.source.until) return emit('jump', a)
  emit('trim', a, a + length.value)
}
function adjust(side: string, delta: number) {
  const { start, end, source } = props
  if (side === 'in') return clamp(start + delta, Math.max(source.origin, end - 10000), end - 500)
  return clamp(end + delta, start + 500, Math.min(source.until, start + 10000))
}
function resize(ms: number) {
  const duration = clamp(ms, 500, Math.min(span.value, 10000))
  const end = Math.min(props.start + duration, props.source.until)
  emit('trim', end - duration, end)
}
function changeDuration(event: Event) {
  const input = event.target as HTMLInputElement
  const seconds = input.valueAsNumber
  input.value = (length.value / 1000).toFixed(3)
  if (Number.isFinite(seconds)) resize(Math.round(seconds * 1000))
}
function set(side: string, n: number, a = props.start, b = props.end) {
  const { origin, until, duration } = props.source
  n = clamp(n, 0, duration)
  if (n < origin || n > until || (side === 'in' && n > until - 500 && until < duration))
    return emit('jump', side === 'in' ? n : Math.max(0, n - (b - a)))
  if (side === 'in') {
    a = Math.min(n, until - 500)
    b = clamp(b, a + 500, Math.min(until, a + 10000))
  } else if (side === 'out') {
    b = Math.max(n, origin + 500)
    a = clamp(a, Math.max(origin, b - 10000), b - 500)
  }
  emit('trim', a, b)
}
function change(event: Event, side: string, old: number) {
  const input = event.target as HTMLInputElement
  const match = input.value.match(/^(?:(\d+):)?(\d+(?:\.\d{1,3})?)$/)
  input.value = stamp(old)
  if (match) set(side, Math.round((Number(match[1] || 0) * 60 + Number(match[2])) * 1000))
}
function drag(e: PointerEvent, side: string) {
  const el = e.currentTarget as HTMLElement
  const width = strip.value!.clientWidth
  const scale = visible.value / width
  const a = props.start,
    b = props.end
  el.setPointerCapture(e.pointerId)
  el.onpointermove = (event) => {
    const delta = Math.round((event.clientX - e.clientX) * scale)
    const n = (side === 'out' ? b : a) + delta
    if (side === 'head') emit('seek', clamp(head + delta, a, b - 1))
    else if (side === 'move') move(clamp(n, props.source.origin, props.source.until - (b-a)))
    else
      set(
        side,
        side === 'in'
          ? clamp(n, Math.max(b - 10000, props.source.origin), b - 500)
          : clamp(n, a + 500, Math.min(a + 10000, props.source.until)),
        a,
        b,
      )
  }
  const head = props.time
  el.onlostpointercapture = () => (el.onpointermove = null)
}
defineExpose({ set, move })
</script>
<template>
  <section class="timeline panel">
    <div class="row heading">
      <h2><Scissors /> Trim</h2>
      <div class="row times">
        <div v-for="side in ['in', 'out']" :key="side" class="endpoint">
          <label :for="side">{{ side === 'in' ? 'In' : 'Out' }}</label>
          <div class="stepper">
            <button :title="`Move ${side} point 100 ms earlier`" :aria-label="`Move ${side} point 100 ms earlier`"
              :disabled="adjust(side, -100) === (side === 'in' ? start : end)" @click="set(side, adjust(side, -100))"><Minus/></button>
            <input :id="side" :value="stamp(side === 'in' ? start : end)"
              @change="change($event, side, side === 'in' ? start : end)"
              @keydown.enter="($event.target as HTMLInputElement).blur()"/>
            <button :title="`Move ${side} point 100 ms later`" :aria-label="`Move ${side} point 100 ms later`"
              :disabled="adjust(side, 100) === (side === 'in' ? start : end)" @click="set(side, adjust(side, 100))"><Plus/></button>
          </div>
        </div>
      </div>
      <label class="row duration"><Clock3 /> Duration
        <input type="number" aria-label="Duration in seconds" min="0.5" :max="Math.min(10, span / 1000)"
          step="0.1" :value="Number((length / 1000).toFixed(3))" @change="changeDuration"
          @keydown.enter="($event.target as HTMLInputElement).blur()"/> s
      </label>
      <div class="row timeline-tools">
        <div class="row" role="group" aria-label="Move selection">
          <button title="Move selection back 100 ms" aria-label="Move selection back 100 ms"
            :disabled="start === 0" @click="move(start - 100)"><ChevronLeft /></button>
          100 ms
          <button title="Move selection forward 100 ms" aria-label="Move selection forward 100 ms"
            :disabled="end === source.duration" @click="move(start + 100)"><ChevronRight /></button>
        </div>
        <div class="row" role="group" aria-label="Timeline zoom">
          <button title="Zoom out" aria-label="Zoom out" :disabled="zoom === 1"
            @click="zoom = 2 ** (Math.ceil(Math.log2(zoom)) - 1)"><ZoomOut /></button>
          {{ zoom }}×
          <button title="Zoom in" aria-label="Zoom in" :disabled="zoom >= maxZoom"
            @click="zoom = Math.min(maxZoom, zoom * 2)"><ZoomIn /></button>
        </div>
      </div>
    </div>
    <div class="ruler">
      <span v-for="i in 7" :key="i">{{
        stamp(left + Math.round(((i - 1) * visible) / 6)).slice(0, visible < 6000 ? -1 : -4)
      }}</span>
    </div>
    <div class="track">
    <div
      ref="strip"
      class="strip"
      @pointerdown.self="move(clamp(left + Math.round($event.offsetX * visible / strip!.clientWidth - length / 2), source.origin, source.until - length))"
    >
      <img v-if="source.strip" class="thumbnails" alt="" :src="source.strip"/>
      <div v-else class="thumbnails stream-track"/>
      <canvas v-if="zoom > 1 && source.preview" ref="frames" class="thumbnails" width="1920" height="90" aria-hidden="true"/>
      <div
        class="selection"
        :style="{ left: percent(start), width: (length * 100) / visible + '%' }"
        @pointerdown="drag($event, 'move')"
      >
        <button
          v-for="side in ['in', 'out']"
          :key="side"
          :class="side"
          :aria-label="'Trim ' + side"
          @pointerdown.stop="drag($event, side)"
          @keydown.left.exact.stop.prevent="set(side, adjust(side, -100))"
          @keydown.right.exact.stop.prevent="set(side, adjust(side, 100))"
        ><GripVertical /></button>
      </div>
      <div class="head" :style="{ left: percent(time) }" @pointerdown="drag($event, 'head')" />
    </div>
    </div>
    <input v-if="zoom > 1" class="navigator" type="range" aria-label="Selection position"
      :min="source.origin" :max="source.until - length" :value="start" :aria-valuetext="stamp(start)"
      @keydown.shift.left.prevent="move(start - 100)" @keydown.shift.right.prevent="move(start + 100)"
      @input="move(($event.target as HTMLInputElement).valueAsNumber)"/>
    <div v-if="source.duration > span" class="row windows">
      <button :disabled="!source.origin" @click="emit('jump', Math.max(0, source.origin - 10000))">
        <ChevronLeft /> Earlier
      </button>
      {{ stamp(source.duration) }}
      <button :disabled="source.until >= source.duration" @click="emit('jump', source.until)">
        Later <ChevronRight />
      </button>
    </div>
  </section>
</template>
