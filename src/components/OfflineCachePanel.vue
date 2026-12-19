<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useMediaCache } from '@/composables/useMediaCache'
import { swAvailable, cacheApiAvailable } from '@/services/mediaCache'
import type { MediaGroupId } from '@/types/media'

const {
  init,
  manifest,
  progressOf,
  countOf,
  summaryOf,
  start,
  pause,
  resume,
  retry,
  clear,
  clearEverything,
  persist,
  quota,
  downloadBlocked,
} = useMediaCache()

onMounted(() => void init())

/** 参与第二档下载的分组（misc 为未引用残留，不提供下载） */
const DOWNLOADABLE: MediaGroupId[] = [
  'learn',
  'dishes',
  'games',
  'themed',
  'voices',
  'story',
  'poem',
]

function fmtBytes(n?: number): string {
  if (!n && n !== 0) return '—'
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${Math.max(1, Math.round(n / 1024))} KB`
}

const sw = swAvailable()
const cacheApi = cacheApiAvailable()
const backendText = computed(() => {
  if (sw && cacheApi) return 'Service Worker + Cache API（主路径）'
  return '无 Service Worker，已切换 IndexedDB Blob 兜底'
})

const quotaText = computed(() => {
  const q = quota.value
  if (!q?.quota) return '当前浏览器未返回配额信息'
  return `已用 ${fmtBytes(q.usage)} / 可用 ${fmtBytes(q.quota)}`
})

const persistState = ref<'idle' | 'ok' | 'fail'>('idle')
async function onPersist() {
  const ok = await persist()
  persistState.value = ok ? 'ok' : 'fail'
}

/* ---------------- 第三档：全量下载 ---------------- */

/** 阻断原因（纯计算，不再在 computed 里写 ref） */
const blockReason = computed(() => downloadBlocked())
const fullBlocked = computed(() => blockReason.value.blocked)
const confirmArmed = ref(false)

const fullTotal = computed(() => {
  return DOWNLOADABLE.reduce((sum, g) => sum + (manifest.value.groups[g]?.bytes ?? 0), 0)
})

function onFullDownload() {
  if (fullBlocked.value) return
  if (!confirmArmed.value) {
    confirmArmed.value = true
    return
  }
  confirmArmed.value = false
  for (const g of DOWNLOADABLE) start(g)
}

async function onClearAll() {
  if (!window.confirm('确定清空全部离线缓存吗？收藏、今日清单等个人数据不受影响。')) return
  await clearEverything()
}

/** 该组是否已全部缓存（与徽标同一数据源，重启后依然成立） */
function isFull(g: MediaGroupId): boolean {
  const c = countOf(g)
  return c.total > 0 && c.done >= c.total
}

const anyRunning = computed(() => DOWNLOADABLE.some((g) => progressOf(g).status === 'running'))
const anyPaused = computed(() => DOWNLOADABLE.some((g) => progressOf(g).status === 'paused'))

/**
 * 状态文案以「真实已缓存数」为准，再叠加本次下载任务的进度状态，
 * 避免出现「徽标 120/120、状态却写未下载」这种自相矛盾。
 */
function statusText(g: MediaGroupId): string {
  const s = progressOf(g)
  if (s.failed.length && s.status !== 'running') return `有 ${s.failed.length} 条失败`
  switch (s.status) {
    case 'running':
      return s.failed.length ? `下载中 · ${s.failed.length} 条失败` : '下载中'
    case 'paused':
      return '已暂停'
    case 'done':
      return '已完成'
    default:
      return isFull(g) ? '已完成' : '未下载'
  }
}

/** 进度条与徽标同口径：按条数，全部缓存即 100% */
function progressPct(g: MediaGroupId): number {
  const c = countOf(g)
  if (!c.total) return 100
  if (c.done >= c.total) return 100
  return Math.max(0, Math.min(100, Math.round((c.done / c.total) * 100)))
}
</script>

<template>
  <section class="card-soft space-y-4 p-4">
    <div>
      <h3 class="font-bold text-ink">离线缓存</h3>
      <p class="text-xs text-ink-muted">
        把封面和朗读音频下载到本机，没网也能看能听；不会自动全量下载，按模块选择。
      </p>
    </div>

    <!-- 存储环境与配额 -->
    <div class="space-y-1 rounded-2xl bg-cream-100 p-3 text-xs text-ink-soft">
      <p>存储方式：{{ backendText }}</p>
      <p>配额：{{ quotaText }}</p>
      <div class="flex items-center gap-2 pt-1">
        <button class="btn btn-ghost !px-3 !py-1.5 text-xs" @click="onPersist">
          申请持久化存储
        </button>
        <span v-if="quota?.persisted" class="text-learn-deep">已申请到持久化</span>
        <span v-else-if="persistState === 'fail'" class="text-ink-muted">
          当前环境（如微信内）通常申请不到，属正常情况
        </span>
      </div>
    </div>

    <!-- 第一档：首屏壳资源（自动） -->
    <div class="rounded-2xl border border-cream-200 p-3">
      <div class="flex items-center justify-between gap-2">
        <div>
          <p class="text-sm font-bold text-ink">第一档 · 首屏关键资源</p>
          <p class="text-xs text-ink-muted">
            {{ summaryOf('shell')?.description }} · {{ fmtBytes(summaryOf('shell')?.bytes) }}
          </p>
        </div>
        <span class="chip chip-off">已缓存 {{ countOf('shell').done }}/{{ countOf('shell').total }}</span>
      </div>
    </div>

    <!-- 第二档：按模块下载 -->
    <div class="space-y-3">
      <div class="flex items-center justify-between gap-2">
        <p class="text-xs font-bold text-ink-soft">第二档 · 按模块 / 合集下载</p>
        <button
          v-if="anyRunning"
          class="btn btn-ghost !px-3 !py-1.5 text-xs"
          @click="pause"
        >
          全部暂停
        </button>
        <button
          v-else-if="anyPaused"
          class="btn btn-primary !px-3 !py-1.5 text-xs"
          @click="resume"
        >
          继续全部
        </button>
      </div>
      <p class="text-xs text-ink-muted">
        多个模块可同时下载，共用一个 5 路并发池，会交替推进；暂停对全部模块生效。
      </p>
      <div
        v-for="g in DOWNLOADABLE"
        :key="g"
        class="rounded-2xl border border-cream-200 p-3"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="text-sm font-bold text-ink">{{ summaryOf(g)?.title }}</p>
            <p class="text-xs text-ink-muted">
              {{ summaryOf(g)?.description }} · {{ fmtBytes(summaryOf(g)?.bytes) }}
            </p>
          </div>
          <span class="chip chip-off shrink-0">
            已缓存 {{ countOf(g).done }}/{{ countOf(g).total }}
          </span>
        </div>

        <!-- 进度条 -->
        <div class="mt-2 h-1.5 overflow-hidden rounded-full bg-cream-200">
          <div
            class="h-full rounded-full bg-learn transition-all"
            :style="{ width: `${progressPct(g)}%` }"
          ></div>
        </div>

        <div class="mt-2 flex flex-wrap items-center gap-2 text-xs">
          <span class="text-ink-muted">{{ statusText(g) }}</span>
          <button
            class="btn btn-primary !px-3 !py-1.5"
            :disabled="isFull(g) && !progressOf(g).failed.length"
            @click="start(g)"
          >
            {{
              progressOf(g).failed.length
                ? '重新下载'
                : isFull(g)
                  ? '已全部缓存'
                  : countOf(g).done > 0
                    ? '继续下载'
                    : '下载此模块'
            }}
          </button>
          <button
            v-if="progressOf(g).failed.length"
            class="btn btn-ghost !px-3 !py-1.5"
            @click="retry(g)"
          >
            重试失败项
          </button>
          <button class="btn btn-ghost !px-3 !py-1.5 text-ink-muted" @click="clear(g)">
            清理
          </button>
        </div>
      </div>
    </div>

    <!-- 第三档：全量 -->
    <div class="rounded-2xl border border-coral/30 bg-coral-light/40 p-3">
      <p class="text-sm font-bold text-ink">第三档 · 全部内容</p>
      <p class="text-xs text-ink-muted">
        合计约 {{ fmtBytes(fullTotal) }}，仅建议在 Wi-Fi 环境下载；需二次确认。
      </p>
      <p v-if="blockReason.network" class="mt-1 text-xs text-coral-deep">
        当前疑似蜂窝网络，已禁用全量下载。
      </p>
      <p v-if="blockReason.quota" class="mt-1 text-xs text-coral-deep">
        设备剩余存储配额不足，已禁用全量下载，可先按模块缓存。
      </p>
      <div class="mt-2 flex flex-wrap items-center gap-2">
        <button
          class="btn btn-primary"
          :disabled="fullBlocked"
          @click="onFullDownload"
        >
          {{ confirmArmed ? '再次点击确认下载全部' : '下载全部内容' }}
        </button>
        <button class="btn btn-ghost !px-3 !py-1.5 text-ink-muted" @click="onClearAll">
          清空全部缓存
        </button>
      </div>
    </div>

    <!-- 四个隔离存储域说明 -->
    <div class="space-y-1 rounded-2xl bg-cream-100 p-3 text-xs leading-relaxed text-ink-soft">
      <p class="font-bold text-ink">缓存生效范围（务必知悉）</p>
      <p>
        缓存只在当前打开的入口内生效。以下四个入口的存储互相隔离、不共享：
        Chrome 标签页、添加到主屏的 WebAPK、微信内置浏览器、其他国产浏览器。
      </p>
      <p>
        在一个入口下载过的内容，换到另一个入口不会自动出现，需要在该入口重新缓存；
        不能保证“下载一次，到处都能用”。
      </p>
    </div>
  </section>
</template>
