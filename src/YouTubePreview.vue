<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'

const props = defineProps<{ id: string; start: number; end: number; checking: boolean }>()
const emit = defineEmits<{ time: [number]; playing: [boolean]; error: [] }>()
const frame = ref<HTMLIFrameElement>()
const origin = 'https://www.youtube.com'
const params = new URLSearchParams({
  enablejsapi: '1', origin: location.origin, playsinline: '1', start: String(Math.floor(props.start / 1000)),
})
let ready = false
let listening: number
let timeout: number
let target = props.start
let autoplay = true
let seekingUntil = 0

// Keep YouTube scripts inside the cross-origin player, away from local session and upload credentials.
function send(message: object) {
  frame.value?.contentWindow?.postMessage(JSON.stringify({ ...message, id: 1, channel: 'widget' }), origin)
}
function command(func: string, ...args: unknown[]) {
  if (ready) send({ event: 'command', func, args })
}
function seek(ms: number) {
  target = ms
  seekingUntil = performance.now() + 450
  command('seekTo', ms / 1000, true)
}
function play() {
  autoplay = true
  command('playVideo')
}
function pause() {
  autoplay = false
  command('pauseVideo')
}
function receive(event: MessageEvent) {
  if (event.origin !== origin || event.source !== frame.value?.contentWindow) return
  let message
  try { message = JSON.parse(event.data) } catch { return }
  if (message?.event === 'onReady' && !ready) {
    ready = true
    clearInterval(listening)
    clearTimeout(timeout)
    command('addEventListener', 'onStateChange')
    command('addEventListener', 'onError')
    command('mute')
    seek(target)
    if (autoplay) play()
    else pause()
    return
  }
  if (message?.event === 'onError') return emit('error')
  if (!ready) return
  const state = message.event === 'onStateChange' ? message.info : message.info?.playerState
  if (state === 1 || state === 2) emit('playing', state === 1)
  if (state === 0 && autoplay) {
    seek(props.start)
    play()
    return
  }
  const seconds = message.info?.currentTime
  if (!Number.isFinite(seconds) || performance.now() < seekingUntil) return
  const ms = Math.round(seconds * 1000)
  if (ms >= props.end || ms < props.start - 300) seek(props.start)
  else if (props.checking && ms >= props.start + 500 && ms < props.end - 500) seek(props.end - 500)
  else emit('time', Math.max(props.start, ms))
}
onMounted(() => {
  window.addEventListener('message', receive)
  listening = window.setInterval(() => send({ event: 'listening' }), 250)
  timeout = window.setTimeout(() => {
    clearInterval(listening)
    emit('error')
  }, 15000)
})
onUnmounted(() => {
  clearInterval(listening)
  clearTimeout(timeout)
  window.removeEventListener('message', receive)
})
defineExpose({ play, pause, seek })
</script>

<template>
  <iframe ref="frame" title="YouTube streaming preview" :src="`${origin}/embed/${id}?${params}`"
    allow="autoplay; encrypted-media; fullscreen" referrerpolicy="strict-origin-when-cross-origin"/>
</template>

<style scoped>
iframe {width:100%;height:100%;border:0;display:block}
</style>
