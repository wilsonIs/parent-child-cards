/**
 * IndexedDB 兜底存储。
 *
 * 当 Service Worker / Cache API 不可用（典型：微信 iOS、部分安卓 X5 内核）时，
 * Blob 写入这里；播放/图片加载在元素层面用 objectURL 取回。
 * 元数据独立存在 meta 仓库，UI 据此显示「已缓存 X/Y」，不扫描 Blob 仓库。
 */
import {
  IDB_BLOB_STORE,
  IDB_META_STORE,
  IDB_NAME,
  IDB_VERSION,
} from './cacheVersion'
import type { MediaGroupId, MediaMeta } from '@/types/media'

let dbPromise: Promise<IDBDatabase> | null = null

export function isIdbAvailable(): boolean {
  return typeof indexedDB !== 'undefined'
}

function openDb(): Promise<IDBDatabase> {
  if (!isIdbAvailable()) return Promise.reject(new Error('IndexedDB 不可用'))
  if (dbPromise) return dbPromise

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(IDB_BLOB_STORE)) {
        db.createObjectStore(IDB_BLOB_STORE)
      }
      if (!db.objectStoreNames.contains(IDB_META_STORE)) {
        const meta = db.createObjectStore(IDB_META_STORE, { keyPath: 'path' })
        meta.createIndex('group', 'group', { unique: false })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB 打开失败'))
  })
  return dbPromise
}

function txRequest<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, mode)
        const req = fn(tx.objectStore(store))
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error ?? new Error('IndexedDB 操作失败'))
      }),
  )
}

export async function idbPutBlob(path: string, blob: Blob): Promise<void> {
  await txRequest<IDBValidKey>(IDB_BLOB_STORE, 'readwrite', (s) => s.put(blob, path))
}

export function idbGetBlob(path: string): Promise<Blob | null> {
  return txRequest<Blob | null>(IDB_BLOB_STORE, 'readonly', (s) => s.get(path)).then(
    (r) => (r ?? null) as Blob | null,
  )
}

export async function idbDeleteBlob(path: string): Promise<void> {
  await txRequest(IDB_BLOB_STORE, 'readwrite', (s) => s.delete(path))
}

export async function idbPutMeta(meta: MediaMeta): Promise<void> {
  await txRequest(IDB_META_STORE, 'readwrite', (s) => s.put(meta))
}

export function idbGetMeta(path: string): Promise<MediaMeta | null> {
  return txRequest<MediaMeta | null>(IDB_META_STORE, 'readonly', (s) =>
    s.get(path),
  ).then((r) => (r ?? null) as MediaMeta | null)
}

export function idbAllMeta(): Promise<MediaMeta[]> {
  return txRequest<MediaMeta[]>(IDB_META_STORE, 'readonly', (s) =>
    s.getAll(),
  ).then((r) => (r ?? []) as MediaMeta[])
}

export async function idbDeleteMeta(path: string): Promise<void> {
  await txRequest(IDB_META_STORE, 'readwrite', (s) => s.delete(path))
}

/** 清空指定分组的 Blob 与元数据 */
export async function idbClearGroup(group: MediaGroupId): Promise<void> {
  const db = await openDb()
  const meta = await idbAllMeta()
  const targets = meta.filter((m) => m.group === group)
  const tx = db.transaction([IDB_BLOB_STORE, IDB_META_STORE], 'readwrite')
  const blobStore = tx.objectStore(IDB_BLOB_STORE)
  const metaStore = tx.objectStore(IDB_META_STORE)
  for (const m of targets) {
    blobStore.delete(m.path)
    metaStore.delete(m.path)
  }
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB 清空失败'))
  })
}

/** 清空全部离线媒体（Blob + 元数据） */
export async function idbClearAll(): Promise<void> {
  const db = await openDb()
  const tx = db.transaction([IDB_BLOB_STORE, IDB_META_STORE], 'readwrite')
  tx.objectStore(IDB_BLOB_STORE).clear()
  tx.objectStore(IDB_META_STORE).clear()
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB 清空失败'))
  })
}
