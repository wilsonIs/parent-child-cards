/**
 * 离线媒体缓存核心服务（单例）。
 *
 * 双后端：
 * - 主路径：Service Worker + Cache API（pcc-media-<version>）；
 * - 兜底：IndexedDB 存 Blob（无 SW 环境，如微信 iOS / 部分安卓 X5）。
 *
 * 不使用 localStorage 存媒体。元数据索引（path/size/version/ts/group/backend）
 * 独立维护，列表页据此显示「已缓存 X/Y」，不做全量扫描。
 */
import { CACHE_VERSION, MEDIA_CACHE } from './cacheVersion'
import {
  idbAllMeta,
  idbClearAll,
  idbClearGroup,
  idbDeleteBlob,
  idbDeleteMeta,
  idbGetBlob,
  idbPutBlob,
  idbPutMeta,
  isIdbAvailable,
} from './idbMedia'
import type {
  GroupProgress,
  MediaEntry,
  MediaGroupId,
  MediaManifest,
  MediaMeta,
} from '@/types/media'

/* -------------------------------------------------------------------------- */
/* 基础工具                                                                    */
/* -------------------------------------------------------------------------- */

/** 站点相对路径 → 完整 URL（尊重 --base=/parent-child-cards/） */
export function assetUrl(path: string): string {
  const base = (import.meta.env.BASE_URL || '/').replace(/\/$/, '')
  const p = path.replace(/^\//, '')
  return `${base}/${p}`
}

/** 任意 src（完整 URL 或相对路径）→ 清单里的相对路径 */
export function toAssetPath(src: string): string {
  const base = (import.meta.env.BASE_URL || '/').replace(/\/$/, '')
  let p = src
  if (base && p.startsWith(base)) p = p.slice(base.length)
  return p.replace(/^\/+/, '')
}

function contentType(path: string): string {
  if (path.endsWith('.mp3')) return 'audio/mpeg'
  if (path.endsWith('.wav')) return 'audio/wav'
  if (path.endsWith('.m4a')) return 'audio/mp4'
  if (path.endsWith('.jpg') || path.endsWith('.jpeg')) return 'image/jpeg'
  if (path.endsWith('.png')) return 'image/png'
  if (path.endsWith('.webp')) return 'image/webp'
  if (path.endsWith('.gif')) return 'image/gif'
  return 'application/octet-stream'
}

export function cacheApiAvailable(): boolean {
  return typeof caches !== 'undefined'
}

export function swAvailable(): boolean {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator
}

/* -------------------------------------------------------------------------- */
/* 单例状态                                                                    */
/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/* 清单（运行时按需加载，不进主包）                                             */
/* -------------------------------------------------------------------------- */

let manifest: MediaManifest = {
  version: CACHE_VERSION,
  generatedAt: '',
  groups: {},
  entries: [],
}
let manifestLoaded = false
let manifestPromise: Promise<void> | null = null
/** path → entry，O(1) 查询；清单加载后重建 */
let entryByPath: Map<string, MediaEntry> | null = null

export function isManifestLoaded(): boolean {
  return manifestLoaded
}

/**
 * 加载构建期生成的清单（public/media-manifest.json，约 100~200KB）。
 * 只在空闲初始化或设置页打开时调用，避免拖慢首屏。
 */
export async function loadManifest(): Promise<void> {
  if (manifestLoaded) return
  if (manifestPromise) return manifestPromise
  manifestPromise = (async () => {
    try {
      const res = await fetch(assetUrl('media-manifest.json'), {
        credentials: 'same-origin',
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      manifest = (await res.json()) as MediaManifest
      manifestLoaded = true
      entryByPath = new Map(manifest.entries.map((e) => [e.path, e]))
      scheduleEmit()
    } catch (err) {
      manifestLoaded = false
      console.warn('媒体清单加载失败，离线缓存功能降级', err)
    } finally {
      manifestPromise = null
    }
  })()
  return manifestPromise
}

function entryOf(path: string): MediaEntry | undefined {
  if (!entryByPath) entryByPath = new Map(manifest.entries.map((e) => [e.path, e]))
  return entryByPath.get(path)
}

/** path → 元数据（内存索引；启动时从后端回填） */
const metaMap = new Map<string, MediaMeta>()

const GROUP_ORDER: MediaGroupId[] = [
  'shell',
  'learn',
  'dishes',
  'games',
  'themed',
  'voices',
  'story',
  'poem',
]

function emptyProgress(total = 0, bytesTotal = 0): GroupProgress {
  return {
    status: 'idle',
    done: 0,
    total,
    bytes: 0,
    bytesTotal,
    failed: [],
  }
}

const groupProgress = new Map<MediaGroupId, GroupProgress>()

/* -------------------------------------------------------------------------- */
/* 清单访问                                                                    */
/* -------------------------------------------------------------------------- */

export function getManifest(): MediaManifest {
  return manifest
}

export function entriesOf(group: MediaGroupId): MediaEntry[] {
  return manifest.entries.filter((e) => e.group === group)
}

export function groupSummary(group: MediaGroupId) {
  return manifest.groups[group]
}

/* -------------------------------------------------------------------------- */
/* 元数据 / 存活校验                                                           */
/* -------------------------------------------------------------------------- */

function remember(meta: MediaMeta) {
  metaMap.set(meta.path, meta)
  scheduleEmit()
}

function forget(path: string) {
  metaMap.delete(path)
  scheduleEmit()
}

/** 批量下载时会有大量 remember，合并成一次微任务通知，避免逐条重渲染 */
let emitScheduled = false
function scheduleEmit() {
  if (emitScheduled) return
  emitScheduled = true
  queueMicrotask(() => {
    emitScheduled = false
    for (const fn of listeners) fn()
  })
}

/** 仅查内存索引（列表徽标用，不碰后端） */
export function isCached(path?: string): boolean {
  if (!path) return false
  const meta = metaMap.get(toAssetPath(path))
  return Boolean(meta && meta.version === CACHE_VERSION)
}

/** 实际到后端校验一条资源是否可读（播放前兜底用） */
export async function verifyCached(path: string): Promise<boolean> {
  const p = toAssetPath(path)
  const meta = metaMap.get(p)
  if (!meta || meta.version !== CACHE_VERSION) return false
  if (meta.backend === 'cache') {
    if (!cacheApiAvailable()) return false
    const cache = await caches.open(MEDIA_CACHE)
    return (await cache.match(assetUrl(p))) !== undefined
  }
  const blob = await idbGetBlob(p)
  return blob !== null
}

export function cachedCountOf(group: MediaGroupId): number {
  const total = entriesOf(group)
  let n = 0
  for (const e of total) if (metaMap.has(e.path)) n++
  return n
}

/* -------------------------------------------------------------------------- */
/* 后端读写                                                                    */
/* -------------------------------------------------------------------------- */

async function readFromCacheApi(path: string): Promise<Blob | null> {
  if (!cacheApiAvailable()) return null
  const cache = await caches.open(MEDIA_CACHE)
  const res = await cache.match(assetUrl(path))
  if (!res) return null
  return res.blob()
}

async function storeToBackend(
  entry: MediaEntry,
  blob: Blob,
): Promise<'cache' | 'idb'> {
  // 主路径：Cache API 可用就写 Cache API；否则落 IDB 兜底。
  if (cacheApiAvailable()) {
    const cache = await caches.open(MEDIA_CACHE)
    const res = new Response(blob, {
      headers: { 'Content-Type': contentType(entry.path) },
    })
    await cache.put(assetUrl(entry.path), res)
    return 'cache'
  }
  if (!isIdbAvailable()) throw new Error('无可用存储后端')
  await idbPutBlob(entry.path, blob)
  return 'idb'
}

async function removeFromBackend(meta: MediaMeta): Promise<void> {
  if (meta.backend === 'cache' && cacheApiAvailable()) {
    const cache = await caches.open(MEDIA_CACHE)
    await cache.delete(assetUrl(meta.path))
  } else if (meta.backend === 'idb') {
    await idbDeleteBlob(meta.path)
  }
  await idbDeleteMeta(meta.path)
  forget(meta.path)
}

/** 启动时回填元数据索引，并清理版本过期条目 */
export async function initCache(): Promise<void> {
  // 清单先到位，后续才能算「已缓存 X/Y」与分档体积
  await loadManifest()
  // 1) IDB 元数据
  if (isIdbAvailable()) {
    const metas = await idbAllMeta()
    for (const m of metas) {
      if (m.version !== CACHE_VERSION) {
        await removeFromBackend(m)
      } else {
        remember(m)
      }
    }
  }
  // 2) Cache API 键名回填（一次性对账，不参与渲染期扫描）
  if (cacheApiAvailable()) {
    const cache = await caches.open(MEDIA_CACHE)
    const keys = await cache.keys()
    for (const req of keys) {
      const path = toAssetPath(req.url)
      if (metaMap.has(path)) continue
      const entry = entryOf(path)
      remember({
        path,
        size: entry?.size ?? 0,
        version: CACHE_VERSION,
        ts: Date.now(),
        group: entry?.group ?? 'misc',
        backend: 'cache',
      })
    }
  }
  // 3) 用真实缓存回填各组进度基线（重启后进度不归零，与徽标同源）
  for (const g of GROUP_ORDER) refreshBaseline(g)
  scheduleEmit()
}

/* -------------------------------------------------------------------------- */
/* 下载并发池（并发 5，位于 4~6 区间；暂停 / 继续 / 失败重试）                 */
/* -------------------------------------------------------------------------- */

const CONCURRENCY = 5
const MAX_ATTEMPTS = 3

interface Task {
  entry: MediaEntry
  group: MediaGroupId
  attempts: number
}

interface GroupPool {
  queue: Task[]
  active: number
}

/**
 * 每个分组一条队列。
 * 之前用单一队列 + FIFO，导致「点了故事(551 条)后再点古诗(887 条)」，
 * 古诗的任务排在故事后面，要等故事全下完才开始 —— 体感就是没有并发。
 * 现在组间轮转取任务，多模块同时推进；总并发仍然是 5（浏览器单域 6 连接）。
 */
const pools = new Map<MediaGroupId, GroupPool>()

function poolOf(group: MediaGroupId): GroupPool {
  let p = pools.get(group)
  if (!p) {
    p = { queue: [], active: 0 }
    pools.set(group, p)
  }
  return p
}

/** 在途文件，防止「继续下载」时重复入队同一文件 */
const inFlight = new Set<string>()
let totalActive = 0
let paused = false
let pumping = false
/** 组间轮转游标 */
let rrCursor = 0

function snapshot(group: MediaGroupId): GroupProgress {
  return groupProgress.get(group) ?? emptyProgress()
}

type Listener = () => void
const listeners = new Set<Listener>()

/** 订阅索引/进度变化；返回退订函数 */
export function subscribe(fn: Listener): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function emit(group: MediaGroupId) {
  void group
  scheduleEmit()
}

/** 该组是否还有排队或在途任务 */
function hasWork(group: MediaGroupId): boolean {
  const p = pools.get(group)
  return Boolean(p && (p.queue.length > 0 || p.active > 0))
}

/** 只以「本组」队列与在途任务判断收尾，不再受其他组影响 */
function maybeFinish(group: MediaGroupId) {
  if (hasWork(group)) return
  const s = snapshot(group)
  if (s.status === 'running' || s.status === 'paused') {
    s.status = s.failed.length ? 'error' : 'done'
  }
}

/** 用已有缓存回填某组进度：done/bytes 与徽标（countOf）同源 */
export function refreshBaseline(group: MediaGroupId): void {
  const s = snapshot(group)
  const list = entriesOf(group)
  let done = 0
  let bytes = 0
  for (const e of list) {
    const m = metaMap.get(e.path)
    if (m && m.version === CACHE_VERSION) {
      done += 1
      bytes += m.size || e.size
    }
  }
  s.done = done
  s.bytes = bytes
  s.total = list.length
  s.bytesTotal = groupSummary(group)?.bytes ?? 0
}

/** 按组轮转取下一条任务 */
function nextTask(): Task | null {
  const n = GROUP_ORDER.length
  for (let i = 0; i < n; i++) {
    const group = GROUP_ORDER[(rrCursor + i) % n]
    const p = pools.get(group)
    if (p && p.queue.length) {
      rrCursor = (rrCursor + i + 1) % n
      return p.queue.shift() as Task
    }
  }
  return null
}

async function fetchBlob(entry: MediaEntry): Promise<Blob> {
  const res = await fetch(assetUrl(entry.path), { credentials: 'same-origin' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return await res.blob()
}

async function runTask(task: Task): Promise<void> {
  const s = snapshot(task.group)
  const pool = poolOf(task.group)
  inFlight.add(task.entry.path)
  try {
    const existed = metaMap.has(task.entry.path)
    const blob = await fetchBlob(task.entry)
    const backend = await storeToBackend(task.entry, blob)
    const meta: MediaMeta = {
      path: task.entry.path,
      size: blob.size || task.entry.size,
      version: CACHE_VERSION,
      ts: Date.now(),
      group: task.group,
      backend,
    }
    await idbPutMeta(meta)
    remember(meta)
    // 同一文件只计一次，避免重复入队后进度超过总数
    if (!existed) {
      s.done += 1
      s.bytes += meta.size
    }
    s.failed = s.failed.filter((p) => p !== task.entry.path)
  } catch (err) {
    if (task.attempts < MAX_ATTEMPTS) {
      task.attempts += 1
      await new Promise((r) => setTimeout(r, 800 * task.attempts))
      pool.queue.push(task)
      return
    }
    if (!s.failed.includes(task.entry.path)) s.failed.push(task.entry.path)
    console.warn('离线下载失败', task.entry.path, err)
  } finally {
    inFlight.delete(task.entry.path)
    totalActive -= 1
    pool.active -= 1
    maybeFinish(task.group)
    emit(task.group)
    // 空出一个并发位，继续补位（组间轮转）
    if (!paused && totalActive < CONCURRENCY) pump()
  }
}

function pump() {
  if (pumping || paused) return
  pumping = true
  try {
    while (!paused && totalActive < CONCURRENCY) {
      const task = nextTask()
      if (!task) break
      totalActive += 1
      poolOf(task.group).active += 1
      void runTask(task)
    }
  } finally {
    pumping = false
  }
}

function setPaused(next: boolean) {
  paused = next
  for (const s of groupProgress.values()) {
    if (next && s.status === 'running') s.status = 'paused'
    else if (!next && s.status === 'paused') s.status = 'running'
  }
}

/** 入队一个分组中尚未缓存的条目 */
export function startGroup(group: MediaGroupId): void {
  const s = snapshot(group)
  const pool = poolOf(group)
  // 重新开始前丢弃本组残留任务，避免重复入队 / 「清理后又被写回」
  pool.queue.length = 0
  refreshBaseline(group)
  s.failed = []
  const pending = entriesOf(group).filter(
    (e) => !metaMap.has(e.path) && !inFlight.has(e.path),
  )
  if (pending.length === 0 && !hasWork(group)) {
    s.status = 'done'
    emit(group)
    return
  }
  s.status = 'running'
  for (const entry of pending) pool.queue.push({ entry, group, attempts: 0 })
  // 用户显式点下载 = 恢复全局暂停
  if (paused) setPaused(false)
  pump()
  emit(group)
}

export function pauseAll(): void {
  setPaused(true)
  emit('misc')
}

export function resumeAll(): void {
  setPaused(false)
  for (const g of GROUP_ORDER) if (!hasWork(g)) maybeFinish(g)
  pump()
  emit('misc')
}

/** 重试某分组上次失败的条目 */
export function retryFailed(group: MediaGroupId): void {
  const s = snapshot(group)
  const pool = poolOf(group)
  const paths = [...s.failed]
  s.failed = []
  for (const path of paths) {
    const entry = entryOf(path)
    if (entry && !inFlight.has(path) && !metaMap.has(path)) {
      pool.queue.push({ entry, group, attempts: 0 })
    }
  }
  if (!paths.length) {
    maybeFinish(group)
    emit(group)
    return
  }
  s.status = 'running'
  if (paused) setPaused(false)
  pump()
  emit(group)
}

export function getProgress(group: MediaGroupId): GroupProgress {
  return snapshot(group)
}

export function allGroups(): MediaGroupId[] {
  return GROUP_ORDER
}

/* -------------------------------------------------------------------------- */
/* 清理                                                                        */
/* -------------------------------------------------------------------------- */

export async function clearGroup(group: MediaGroupId): Promise<void> {
  // 先撤掉该组还在排队的任务，否则刚清完又会被下载写回
  const pool = poolOf(group)
  pool.queue.length = 0
  const metas = [...metaMap.values()].filter((m) => m.group === group)
  for (const m of metas) await removeFromBackend(m)
  if (cacheApiAvailable()) {
    const cache = await caches.open(MEDIA_CACHE)
    const keys = await cache.keys()
    for (const req of keys) {
      const path = toAssetPath(req.url)
      const entry = entryOf(path)
      if (entry?.group === group) await cache.delete(req)
    }
  }
  await idbClearGroup(group)
  for (const m of metas) forget(m.path)
  groupProgress.set(group, emptyProgress(entriesOf(group).length, groupSummary(group)?.bytes ?? 0))
  refreshBaseline(group)
  emit(group)
}

export async function clearAll(): Promise<void> {
  if (cacheApiAvailable()) {
    const cache = await caches.open(MEDIA_CACHE)
    const keys = await cache.keys()
    await Promise.all(keys.map((k) => cache.delete(k)))
  }
  await idbClearAll()
  for (const p of pools.values()) p.queue.length = 0
  metaMap.clear()
  for (const g of GROUP_ORDER) {
    groupProgress.set(g, emptyProgress(entriesOf(g).length, groupSummary(g)?.bytes ?? 0))
    refreshBaseline(g)
  }
  emit('misc')
}

/* -------------------------------------------------------------------------- */
/* 配额 / 持久化 / 网络类型                                                    */
/* -------------------------------------------------------------------------- */

export interface QuotaInfo {
  usage?: number
  quota?: number
  persisted: boolean
}

export async function estimateQuota(): Promise<QuotaInfo | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null
  try {
    const { usage, quota } = await navigator.storage.estimate()
    let persisted = false
    try {
      persisted = (await navigator.storage.persisted?.()) ?? false
    } catch {
      persisted = false
    }
    return { usage, quota, persisted }
  } catch {
    return null
  }
}

export async function requestPersist(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false
  try {
    return (await navigator.storage.persist()) === true
  } catch {
    return false
  }
}

/** 是否按蜂窝网络估算（全量下载仅 Wi-Fi 时允许） */
export function isCellular(): boolean {
  const nav = navigator as Navigator & {
    connection?: { effectiveType?: string; type?: string }
  }
  const conn = nav.connection
  if (!conn) return false // 拿不到网络类型时由 UI 二次确认兜底
  if (conn.type === 'cellular') return true
  return ['2g', '3g', 'slow-2g'].includes(conn.effectiveType ?? '')
}

/* -------------------------------------------------------------------------- */
/* 播放 / 图片解析（无 SW 时用 objectURL 从 IDB/Cache 取回）                   */
/* -------------------------------------------------------------------------- */

const objectUrls = new Map<string, string>()

/**
 * 返回可直接赋给 <audio>/<img> 的地址：
 * - 已缓存：从后端取 Blob 生成 objectURL（Cache API / IDB 都走这条）；
 * - 未缓存：返回网络相对/绝对地址，元素正常走网络。
 */
export async function resolveMediaUrl(
  src: string,
  opts?: { probe?: boolean },
): Promise<{ url: string; blobUrl: boolean }> {
  const path = toAssetPath(src)
  const meta = metaMap.get(path)
  if (!meta || meta.version !== CACHE_VERSION) {
    // 索引里没有：默认直接返回网络地址，不碰 Cache API。
    // 列表里每张图都先等一次 cache.open()+match() 才开始下载，首屏会明显变慢。
    // 音频这类「一次只播一个、离线必须能响」的场景传 probe=true，
    // 做一次定向 cache.match（启动时索引还没回填也能命中）。
    if (!opts?.probe) return { url: assetUrl(path), blobUrl: false }
    const probed = await readFromCacheApi(path)
    if (!probed) return { url: assetUrl(path), blobUrl: false }
    const prev = objectUrls.get(path)
    if (prev) URL.revokeObjectURL(prev)
    const probeUrl = URL.createObjectURL(probed)
    objectUrls.set(path, probeUrl)
    return { url: probeUrl, blobUrl: true }
  }
  const blob =
    meta.backend === 'idb' ? await idbGetBlob(path) : await readFromCacheApi(path)
  if (!blob) {
    // 索引在但后端丢了：回退网络，并清掉失效索引
    forget(path)
    return { url: assetUrl(path), blobUrl: false }
  }

  const existing = objectUrls.get(path)
  if (existing) URL.revokeObjectURL(existing)
  const url = URL.createObjectURL(blob)
  objectUrls.set(path, url)
  return { url, blobUrl: true }
}

/** 切换条目时释放旧的 objectURL，避免内存泄漏 */
export function revokeMediaUrl(path: string) {
  const p = toAssetPath(path)
  const url = objectUrls.get(p)
  if (url) {
    URL.revokeObjectURL(url)
    objectUrls.delete(p)
  }
}
