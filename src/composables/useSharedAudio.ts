import { ref } from 'vue'
import { useSettingsStore } from '@/stores/settings'
import { resolveMediaUrl, revokeMediaUrl } from '@/services/mediaCache'

/**
 * 朗读控制 composable（语音卡片播放按钮共用）。
 * 模块级单例音频：所有使用方共享同一个 <audio>，保证同一时刻只有一条在播，
 * 点另一张卡会自动打断当前这张；点同一张卡则在播放/暂停间切换。
 *
 * 已离线缓存的资源优先用本地 Blob（Cache API / IndexedDB 兜底）生成 objectURL，
 * 无 Service Worker 的环境（微信 iOS / 部分 X5）也能播本地缓存。
 */
const audioEl =
  typeof Audio !== 'undefined' ? new Audio() : (null as HTMLAudioElement | null)

/** 当前绑定音频的卡片 id */
const activeId = ref<string | null>(null)
/** 最近一次自然播完的卡片 id（供页面做“自动听下一个”） */
const endedId = ref<string | null>(null)
const playing = ref(false)
const loading = ref(false)

let wired = false

function wire() {
  if (!audioEl || wired) return
  wired = true
  audioEl.addEventListener('play', () => (playing.value = true))
  audioEl.addEventListener('pause', () => (playing.value = false))
  audioEl.addEventListener('ended', () => {
    playing.value = false
    endedId.value = activeId.value
    activeId.value = null
  })
  audioEl.addEventListener('waiting', () => (loading.value = true))
  audioEl.addEventListener('canplay', () => (loading.value = false))
  audioEl.addEventListener('playing', () => (loading.value = false))
  audioEl.addEventListener('error', () => {
    loading.value = false
    playing.value = false
  })
}

export function useSharedAudio() {
  wire()
  const settings = useSettingsStore()

  async function play(id: string, src: string) {
    if (!audioEl) return
    endedId.value = null
    // 切到新卡片时重置音源与进度；同一张卡片暂停后继续则保留进度
    if (audioEl.dataset.audioId !== id) {
      // 释放上一条的 objectURL
      if (audioEl.dataset.audioSrc) revokeMediaUrl(audioEl.dataset.audioSrc)
      const { url } = await resolveMediaUrl(src, { probe: true })
      if (!audioEl) return // 等待期间可能已被销毁
      audioEl.dataset.audioId = id
      audioEl.dataset.audioSrc = src
      audioEl.src = url
      audioEl.currentTime = 0
    }
    audioEl.playbackRate = settings.settings.playbackRate
    activeId.value = id
    loading.value = true
    audioEl.play().catch(() => (loading.value = false))
  }

  function toggle(id: string, src: string) {
    if (!audioEl) return
    if (activeId.value === id && playing.value) audioEl.pause()
    else void play(id, src)
  }

  function stop() {
    if (!audioEl) return
    audioEl.pause()
    audioEl.currentTime = 0
    if (audioEl.dataset.audioSrc) revokeMediaUrl(audioEl.dataset.audioSrc)
    audioEl.dataset.audioId = ''
    audioEl.dataset.audioSrc = ''
    activeId.value = null
    playing.value = false
    loading.value = false
    endedId.value = null
  }

  return { activeId, endedId, playing, loading, play, toggle, stop }
}
