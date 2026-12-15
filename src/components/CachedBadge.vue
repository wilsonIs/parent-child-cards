<script setup lang="ts">
import { computed } from 'vue'
import { useMediaCache } from '@/composables/useMediaCache'

/**
 * 「已缓存」徽标：传入该条目关联的媒体路径（音频 / 封面），
 * 音频命中即视为已离线缓存。
 */
const props = defineProps<{ paths?: Array<string | undefined> }>()

const { isCached, stateTick } = useMediaCache()

const cached = computed(() => {
  void stateTick.value // 订阅缓存索引变化
  return (props.paths ?? []).some((p) => p && isCached(p))
})
</script>

<template>
  <span
    v-if="cached"
    class="chip bg-learn-soft text-learn-deep !px-2 !py-0.5 !text-xs"
    aria-label="已离线缓存"
  >
    ✓ 已缓存
  </span>
</template>
