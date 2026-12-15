/**
 * 缓存版本戳。
 *
 * 发版时提升该版本：旧版本写入 Cache API / IndexedDB 的条目会被识别为过期并清理，
 * 避免新旧资源混用。cacheName 与 IDB 元数据里都带这个戳。
 */
export const CACHE_VERSION = 'v1'

/** Cache API：首屏壳资源（图标 / 模块封面 / 场景图） */
export const SHELL_CACHE = `pcc-shell-${CACHE_VERSION}`
/** Cache API：用户主动离线下载的媒体资源 */
export const MEDIA_CACHE = `pcc-media-${CACHE_VERSION}`

/** IndexedDB 兜底库（无 Service Worker 环境使用） */
export const IDB_NAME = 'pcc-media'
export const IDB_VERSION = 1
export const IDB_BLOB_STORE = 'blobs'
export const IDB_META_STORE = 'meta'
