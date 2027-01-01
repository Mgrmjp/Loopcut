import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const bin = `${import.meta.dirname}/.venv/bin`
if (existsSync(`${bin}/yt-dlp`)) process.env.PATH = `${bin}:${process.env.PATH}`

function version(name, ...args) {
  const { status, stdout, stderr } = spawnSync(name, args, { encoding: 'utf8', timeout: 8000 })
  const value = status === 0 && (stdout || stderr).trim().split('\n')[0]
  console.log(`${name === 'python3' ? 'yt-dlp-ejs' : name}: ${value || 'missing'}`)
  return value
}

console.log(`Node: ${process.version}`)
const ffmpeg = version('ffmpeg', '-version')
const ffprobe = version('ffprobe', '-version')
const yt = version('yt-dlp', '--ignore-config', '--version')
const deno = version('deno', '--version')
const ejs = version('python3', '-c', 'from importlib.metadata import version;print(version("yt-dlp-ejs"))')
const prlimit = version('prlimit', '--version')
export const direct = Boolean(yt && deno && ejs && prlimit && (process.env.ALLOW_YOUTUBE ?? '1') === '1')
console.log(`YouTube direct import: ${direct ? 'enabled' : 'disabled'}`)
if (!ffmpeg || !ffprobe) process.exit(1)
