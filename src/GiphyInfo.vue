<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { Check, Copy, ExternalLink, Upload } from 'lucide-vue-next'
import type { GiphySettings, UploadProgress } from '../shared'

const props = defineProps<{
  giphy?: GiphySettings
  saving: boolean
  busy: boolean
  uploaded?: string
  error: string
  progress?: UploadProgress
}>()
const elapsed = ref(0)
let timer: number | undefined
watch(() => props.busy, (busy) => {
  clearInterval(timer)
  elapsed.value = 0
  if (!busy) return
  timer = window.setInterval(() => {
    elapsed.value = Math.max(0, Math.floor((Date.now() - (props.progress?.startedAt ?? Date.now())) / 1000))
  }, 500)
}, { immediate: true })
onUnmounted(() => clearInterval(timer))
const mb = (n: number) => (n / 1e6).toFixed(2) + ' MB'
const stageLabel = computed(() => {
  if (props.progress?.stage === 'Sending') return 'Sending GIF to GIPHY'
  if (props.progress?.stage === 'Waiting') return 'GIPHY is processing your GIF'
  return 'Preparing upload'
})
const detail = computed(() => {
  const p = props.progress
  if (!p) return ''
  const since = elapsed.value ? ` · ${elapsed.value} s elapsed` : ''
  if (p.stage === 'Sending') return `${mb(p.bytes)} of ${mb(p.total)}`
  if (p.stage === 'Waiting') return `${mb(p.bytes)} sent${since}`
  return elapsed.value ? `${elapsed.value} s elapsed` : 'Starting upload…'
})
const percent = computed(() => Math.floor((props.progress?.fraction ?? 0) * 100))
const emit = defineEmits<{ upload: [key: string]; keyChange: [key: string | null] }>()
const key = ref('')
watch(() => props.giphy?.configured, () => { key.value = '' })
function forget() {
  if (confirm('Forget the saved GIPHY key for both local servers?')) emit('keyChange', null)
}

const tags = defineModel<string>('tags', { required: true })
const sourceUrl = defineModel<string>('sourceUrl', { required: true })
const copied = ref('')
const hint = ref('')

async function copy(field: HTMLInputElement | HTMLTextAreaElement) {
  copied.value = hint.value = ''
  try {
    await navigator.clipboard.writeText(field.value.trim())
    copied.value = field.id
  } catch {
    field.select()
    hint.value = 'Text selected. Press Ctrl+C or use your device’s Copy command.'
  }
}
</script>

<template>
  <section class="giphy" @input="copied = hint = ''">
    <h2>GIPHY upload info</h2>
    <label for="tags">Tags <small>Separate with commas</small></label>
    <div>
      <textarea id="tags" ref="tagField" v-model="tags" :readonly="busy" rows="2" placeholder="Add tags"></textarea>
      <button aria-label="Copy tags" :disabled="!tags.trim()" @click="copy($refs.tagField as HTMLTextAreaElement)">
        <Check v-if="copied === 'tags'"/><Copy v-else/> {{ copied === 'tags' ? 'Copied' : 'Copy' }}
      </button>
    </div>
    <label for="sourceUrl">Source URL</label>
    <div>
      <input id="sourceUrl" ref="urlField" v-model="sourceUrl" :readonly="busy" type="url" placeholder="Add a source URL"/>
      <button aria-label="Copy source URL" :disabled="!sourceUrl.trim()" @click="copy($refs.urlField as HTMLInputElement)">
        <Check v-if="copied === 'sourceUrl'"/><Copy v-else/> {{ copied === 'sourceUrl' ? 'Copied' : 'Copy' }}
      </button>
    </div>
    <span role="status">{{ hint || (copied ? (copied === 'tags' ? 'Tags copied.' : 'Source URL copied.') : '') }}</span>
    <div v-if="giphy?.configured" class="key-status">
      <span role="status">{{ giphy.managed ? 'API key set by server' : 'API key saved locally' }}</span>
      <button v-if="!giphy.managed" :disabled="saving || busy" @click="forget">Forget key</button>
    </div>
    <form v-else-if="giphy" @submit.prevent="emit('keyChange', key.trim())">
      <label for="giphyKey">GIPHY API key</label>
      <div>
        <input id="giphyKey" v-model="key" type="password" autocomplete="off" required
          :disabled="busy || saving" placeholder="Paste your key"/>
        <button :disabled="busy || saving || !key.trim()">Save key</button>
      </div>
      <span>Save or upload once to remember this key on this computer.</span>
      <a href="https://developers.giphy.com/dashboard/" target="_blank" rel="noopener noreferrer">Get an API key <ExternalLink/></a>
    </form>
    <p v-if="error" role="alert">{{ error }}</p>
    <template v-if="uploaded !== undefined">
      <a v-if="uploaded" class="primary" :href="uploaded" target="_blank" rel="noopener noreferrer">
        View on GIPHY <ExternalLink/>
      </a>
      <span v-else role="status">Uploaded to GIPHY. No link was returned.</span>
    </template>
    <template v-else>
      <form v-if="giphy" @submit.prevent="$emit('upload', key.trim())">
        <span>{{ giphy.channel ? `Channel: ${giphy.channel}` : 'No channel specified' }} · Uploads may be public.</span>
        <button class="primary" :disabled="busy || saving || (!giphy.configured && !key.trim())">
          <Upload/> {{ busy ? 'Uploading…' : 'Upload to GIPHY' }}
        </button>
        <div v-if="busy" class="upload-progress">
          <div class="upload-line">
            <span role="status">{{ stageLabel }}</span>
            <strong v-if="progress?.stage === 'Sending'">{{ percent }}%</strong>
          </div>
          <progress v-if="progress?.stage === 'Sending'" :value="progress.fraction ?? 0" max="1" aria-label="GIF upload progress"/>
          <progress v-else aria-label="Waiting for GIPHY"/>
          <small>{{ detail }}</small>
        </div>
      </form>
      <a href="https://giphy.com/upload" target="_blank" rel="noopener noreferrer">Open manual upload on GIPHY <ExternalLink/></a>
    </template>
  </section>
</template>

<style scoped>
.giphy {width:min(100%,560px);min-width:0;border-top:1px solid var(--line);padding-top:18px}
label {display:block;margin:14px 0 6px;font-weight:550}
small,span {color:var(--muted);font-weight:400;margin-left:6px}
div {display:flex;gap:8px;align-items:start}
input,textarea {flex:1;min-width:0;padding:10px;font:inherit;color:inherit;background:#111318;border:1px solid #373940;border-radius:7px;resize:vertical}
div button {width:96px;background:#24262d;color:var(--mint);height:42px}
span {display:block;margin:8px 0 0;font-size:13px}
.key-status {align-items:center;justify-content:space-between}
.primary {width:100%}
a:not(.primary) {color:var(--mint);font-size:13px}
a svg {width:14px;height:14px}
.primary {margin-top:12px}
.upload-progress {display:block;margin-top:12px;padding:12px;background:#111318;border:1px solid #373940;border-radius:7px}
.upload-line {display:flex;justify-content:space-between;align-items:center;gap:8px}
.upload-line span {margin:0;color:#e5e7ec;font-size:13px;font-weight:550;line-height:1.3}
.upload-line strong {font-size:13px;color:var(--mint);font-variant-numeric:tabular-nums}
.upload-progress progress {display:block;width:100%;height:8px;margin:10px 0 6px;accent-color:var(--mint)}
.upload-progress small {display:block;margin:0;color:var(--muted);font-size:12px;font-variant-numeric:tabular-nums}
</style>
