/**
 * 离线缓存响应式门面：供设置页、列表徽标、播放组件调用。
 * 底层单例在 services/mediaCache.ts；这里只做 Vue 响应式桥接。
 */
import { computed, ref } from 'vue'
import {
  allGroups,
  cachedCountOf,
  entriesOf,
  estimateQuota,
  getManifest,
  getProgress,
  groupSummary,
  initCache,
  isCached,
  isCellular,
  pauseAll,
  requestPersist,
  resumeAll,
  retryFailed,
  clearAll,
  clearGroup,
  startGroup,
  subscribe,
} from '@/services/mediaCache'
import type {
  GroupProgress,
  MediaGroupId,
  MediaManifest,
  StorageEstimate,
} from '@/types/media'

const ready = ref(false)
const tick = ref(0)
const quota = ref<StorageEstimate | null>(null)
let initialized = false

function refresh() {
  tick.value++
}

/** 模块级订阅：服务端状态变化时刷新响应式快照 */
const off = subscribe(refresh)

export function useMediaCache() {
  /** 启动时初始化一次（回填索引、对账过期条目） */
  async function init() {
    if (initialized) return
    initialized = true
    await initCache()
    ready.value = true
    await refreshQuota()
    // 第一档：首屏壳资源在空闲时自动缓存，不需要用户操作
    const shell = getProgress('shell')
    if (shell.done < shell.total) startGroup('shell')
  }

  async function refreshQuota() {
    quota.value = await estimateQuota()
  }

  const manifest = computed<MediaManifest>(() => getManifest())

  function progressOf(group: MediaGroupId): GroupProgress {
    // 依赖 tick，让订阅触发后重新读取
    void tick.value
    return getProgress(group)
  }

  function countOf(group: MediaGroupId): { done: number; total: number } {
    void tick.value
    return { done: cachedCountOf(group), total: entriesOf(group).length }
  }

  function summaryOf(group: MediaGroupId) {
    return groupSummary(group)
  }

  function groups(): MediaGroupId[] {
    return allGroups()
  }

  function start(group: MediaGroupId) {
    startGroup(group)
    refresh()
  }

  function pause() {
    pauseAll()
    refresh()
  }

  function resume() {
    resumeAll()
    refresh()
  }

  function retry(group: MediaGroupId) {
    retryFailed(group)
    refresh()
  }

  async function clear(group: MediaGroupId) {
    await clearGroup(group)
    refresh()
  }

  async function clearEverything() {
    await clearAll()
    refresh()
  }

  async function persist() {
    const ok = await requestPersist()
    await refreshQuota()
    return ok
  }

  /**
   * 全量下载前的可行性判断：配额不足 / 蜂窝网络时禁用。
   * 纯函数，不写任何 ref —— 原来在 computed 里改 ref 会让按钮状态抖动。
   */
  function downloadBlocked() {
    const reason = { quota: false, network: false }
    if (isCellular()) reason.network = true
    const q = quota.value
    if (q?.quota && q?.usage !== undefined) {
      const groups = manifest.value.groups
      const needed = (Object.keys(groups) as MediaGroupId[])
        .filter((g) => g !== 'misc' && g !== 'shell')
        .reduce((sum, g) => sum + (groups[g]?.bytes ?? 0), 0)
      // 预留 20% 余量；剩余配额低于所需则禁用全量
      if (q.quota - q.usage < needed * 1.2) reason.quota = true
    }
    return { ...reason, blocked: reason.quota || reason.network }
  }

  return {
    ready,
    quota,
    manifest,
    stateTick: tick,
    init,
    progressOf,
    countOf,
    summaryOf,
    groups,
    isCached,
    start,
    pause,
    resume,
    retry,
    clear,
    clearEverything,
    refreshQuota,
    persist,
    downloadBlocked,
  }
}

// 防止 tree-shaking 误删订阅
void off
