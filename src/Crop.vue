<script setup lang="ts">
import type { Crop } from '../shared'
const crop = defineModel<Crop>({ required: true })
const props = defineProps<{ free: boolean }>()
const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v))
function move(dx: number, dy: number, corner: string, c: Crop) {
  if (!corner) {
    crop.value = { ...c, x: clamp(c.x + dx, 1 - c.w), y: clamp(c.y + dy, 1 - c.h) }
    return
  }
  const left = corner.includes('l'),
    top = corner.includes('t')
  const x = left ? c.x + c.w : c.x,
    y = top ? c.y + c.h : c.y
  const maxW = left ? x : 1 - x,
    maxH = top ? y : 1 - y
  let w = c.w + (left ? -dx : dx),
    h = c.h + (top ? -dy : dy)
  if (props.free) {
    w = Math.min(maxW, Math.max(0.05, w))
    h = Math.min(maxH, Math.max(0.05, h))
  } else {
    const scale = Math.min(
      maxW / c.w,
      maxH / c.h,
      Math.max(0.05 / Math.max(c.w, c.h), Math.abs(dx) > Math.abs(dy) ? w / c.w : h / c.h),
    )
    w = c.w * scale
    h = c.h * scale
  }
  crop.value = { x: left ? Math.max(0, x - w) : x, y: top ? Math.max(0, y - h) : y, w, h }
}
function drag(event: PointerEvent, corner = '') {
  const element = event.currentTarget as HTMLElement
  const frame = element.closest('.frame')!.getBoundingClientRect()
  const start = crop.value
  element.setPointerCapture(event.pointerId)
  element.onpointermove = (e) =>
    move((e.clientX - event.clientX) / frame.width, (e.clientY - event.clientY) / frame.height, corner, start)
  element.onlostpointercapture = () => (element.onpointermove = null)
}
function key(e: KeyboardEvent, corner = '') {
  if (!e.key.startsWith('Arrow') || e.shiftKey) return
  e.preventDefault()
  e.stopPropagation()
  move(
    e.key === 'ArrowRight' ? 0.01 : e.key === 'ArrowLeft' ? -0.01 : 0,
    e.key === 'ArrowDown' ? 0.01 : e.key === 'ArrowUp' ? -0.01 : 0,
    corner,
    crop.value,
  )
}
</script>
<template>
  <div
    class="crop"
    :class="{ full: crop.w === 1 && crop.h === 1 }"
    tabindex="0"
    aria-label="Move crop with arrows"
    :style="{
      left: crop.x * 100 + '%',
      top: crop.y * 100 + '%',
      width: crop.w * 100 + '%',
      height: crop.h * 100 + '%',
    }"
    @pointerdown="drag($event)"
    @keydown="key($event)"
  >
    <button
      v-for="corner in ['tl', 'tr', 'bl', 'br']"
      :key="corner"
      :class="corner"
      aria-label="Resize crop with arrows"
      @pointerdown.stop="drag($event, corner)"
      @keydown="key($event, corner)"
    />
  </div>
</template>
