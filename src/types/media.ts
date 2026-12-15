/**
 * 离线媒体缓存相关类型定义。
 *
 * 清单（media-manifest.json）由构建期脚本 scripts/build-media-manifest.mjs
 * 扫描 public/assets 生成，运行时只读；不在代码里硬编码文件清单。
 */

/** 可下载的媒体分组（与构建脚本的分组规则保持一致） */
export type MediaGroupId =
  | 'shell'
  | 'learn'
  | 'dishes'
  | 'games'
  | 'story'
  | 'poem'
  | 'voices'
  | 'themed'
  | 'misc'

/** 清单中的单条资源 */
export interface MediaEntry {
  /** 站点相对路径，如 assets/audio/poem_001.mp3 */
  path: string
  /** 字节数（远端/磁盘真实大小） */
  size: number
  group: MediaGroupId
}

/** 分组汇总（清单内预聚合，供 UI 直接展示，避免全量扫描） */
export interface MediaGroupSummary {
  title: string
  description: string
  count: number
  bytes: number
}

/** 构建期生成的媒体清单 */
export interface MediaManifest {
  /** 与缓存版本戳一致，发版升级后旧缓存失效 */
  version: string
  generatedAt: string
  groups: Partial<Record<MediaGroupId, MediaGroupSummary>>
  entries: MediaEntry[]
}

/** 写入 IndexedDB / Cache API 元数据索引的条目 */
export interface MediaMeta {
  path: string
  size: number
  /** 写入时的缓存版本戳；版本不一致视为过期 */
  version: string
  /** 写入时间戳（ms） */
  ts: number
  group: MediaGroupId
  /** 实际落盘后端：cache = Cache API；idb = IndexedDB Blob 兜底 */
  backend: 'cache' | 'idb'
}

/** 单个分组的下载状态（供 UI 响应式展示） */
export type GroupStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'done'
  | 'error'

export interface GroupProgress {
  status: GroupStatus
  /** 已完成条数（含成功） */
  done: number
  /** 该分组清单总条数 */
  total: number
  /** 已下载字节 */
  bytes: number
  /** 该分组总字节 */
  bytesTotal: number
  /** 失败条目路径 */
  failed: string[]
}

/** 存储配额估算结果 */
export interface StorageEstimate {
  /** 已用字节（浏览器上报，可能为 undefined） */
  usage?: number
  /** 总配额字节 */
  quota?: number
  /** 是否已申请到持久化存储 */
  persisted: boolean
}
