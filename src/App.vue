<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { usePWAUpdate } from '@/composables/usePWAUpdate'
import { useMediaCache } from '@/composables/useMediaCache'

// PWA 更新检测
const { needRefresh, offlineReady, update, close } = usePWAUpdate()

// 离线缓存：回填索引、对账过期条目，并自动缓存首屏壳资源。
// 放到首帧之后的空闲时段：清单加载 + cache.keys() 对账都要占主线程，
// 和首屏渲染抢资源会明显拖慢「打开」的手感。
const { init: initMediaCache } = useMediaCache()
function runWhenIdle(fn: () => void) {
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
  }
  if (w.requestIdleCallback) w.requestIdleCallback(fn, { timeout: 2500 })
  else setTimeout(fn, 1500)
}
onMounted(() => runWhenIdle(() => void initMediaCache()))

// 需要缓存的页面组件名（与路由 meta.keepAlive 对应）
const cachedViews = computed(() => [
  'HomeView',
  'EatView',
  'StoryView',
  'StoryPlayerView',
  'SeriesView',
  'PlayView',
  'PlaySceneView',
  'LearnView',
  'PoemsView',
  'TodayView',
  'FavoritesView',
  'SettingsView',
])
</script>

<template>
  <div class="flex h-full flex-col pb-2">
    <RouterView v-slot="{ Component }">
      <transition name="page" mode="out-in">
        <keep-alive :include="cachedViews">
          <component :is="Component" />
        </keep-alive>
      </transition>
    </RouterView>

    <!-- 离线就绪提示（3秒自动消失）-->
    <Transition name="toast">
      <div
        v-if="offlineReady"
        class="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 rounded-full bg-ink/90 px-5 py-2.5 text-sm text-white shadow-lg"
      >
        ✅ 已可离线使用
      </div>
    </Transition>

    <!-- 发现新版本提示 -->
    <Transition name="toast">
      <div
        v-if="needRefresh"
        class="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 rounded-2xl bg-white px-4 py-3 shadow-xl"
      >
        <span class="text-sm font-semibold text-ink">🎉 发现新内容</span>
        <button
          class="rounded-full bg-coral px-4 py-1.5 text-sm font-bold text-white active:scale-95"
          @click="update"
        >
          更新
        </button>
        <button class="text-sm text-ink-muted" @click="close">稍后</button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.toast-enter-active,
.toast-leave-active {
  transition: all 0.3s ease;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translate(-50%, 20px);
}
</style>
