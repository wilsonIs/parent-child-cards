import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { VitePWA } from 'vite-plugin-pwa'
import { fileURLToPath, URL } from 'node:url'

// 缓存版本戳：发版时提升，旧 SW 缓存与运行时缓存随之失效。
// 与 src/services/cacheVersion.ts 的 CACHE_VERSION 保持一致。
const CACHE_VERSION = 'v1'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    VitePWA({
      registerType: 'autoUpdate',
      // 注意：这里只保留 glob 覆盖不到的文件。
      // 图标已由 globPatterns 收录，若在此重复声明，Workbox 会抛
      // add-to-cache-list-conflicting-entries，整个 SW 直接不工作。
      includeAssets: ['manifest.json'],
      manifest: false,
      workbox: {
        // 关键：运行时必须内联。否则 workbox 被拆成独立 chunk，
        // 整份 sw.js 会被包成 AMD 模块（define([...])），Worker 里没有
        // document，模块注册键退化为 location.href 而被跳过，
        // precacheAndRoute 永不执行 → SW 激活但零缓存。
        inlineWorkboxRuntime: true,
        cacheId: `pcc-${CACHE_VERSION}`,
        // 预缓存只放构建产物（JS/CSS/HTML）+ manifest + 小图标。
        // 封面 / 音频 / 音色体积巨大（全量约 719MB），一律不进预缓存，
        // 改由「离线缓存」按用户选择的分档写入独立 Cache API / IndexedDB。
        globPatterns: ['**/*.{js,css,html,json,svg,woff2,jpg,png,webp,gif}'],
        globIgnores: [
          '**/assets/audio/**',
          '**/assets/covers/**',
          '**/assets/voices/**',
          '**/assets/icons/pwa-source.jpg',
        ],
        // 新 SW 立即激活，不等旧 SW 退出
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        // 用 hash 路由，不需要 SPA 导航 fallback；静态资源直接命中文件
        navigateFallback: null,
        // 运行时缓存策略（按需访问的兜底；主动离线下载走 services/mediaCache.ts）
        runtimeCaching: [
          {
            // 图片：先用缓存快速显示，后台静默更新
            urlPattern: /\.(?:jpg|png|webp|gif)$/,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: `img-cache-${CACHE_VERSION}`,
              expiration: { maxEntries: 500, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
          {
            // 音频：网络优先，失败回退缓存；网络超时后静默降级
            urlPattern: /\.(?:mp3|wav|m4a)$/,
            handler: 'NetworkFirst',
            options: {
              cacheName: `audio-cache-${CACHE_VERSION}`,
              expiration: { maxEntries: 100, maxAgeSeconds: 60 * 60 * 24 * 30 },
              networkTimeoutSeconds: 10,
            },
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: true,
  },
})
