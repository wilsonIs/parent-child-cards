/**
 * 构建期媒体清单生成脚本。
 *
 * 扫描 public/assets 下的真实文件（path + size），按目录/文件名规则分组，
 * 输出 public/media-manifest.json，供运行时计算分档体积与「已缓存 X/Y」。
 * 注意：清单有上千条、上百 KB，必须放在 public 由运行时按需 fetch，
 * 不能 import 进主包（否则首屏要额外解析上百 KB JSON）。
 *
 * 不在代码里硬编码文件清单；文件增减由本脚本在每次构建时重新生成。
 * 稀疏检出 / 缺目录时按实际存在的文件输出，不报错。
 */
import { readdirSync, statSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const publicDir = join(root, 'public', 'assets')
const outFile = join(root, 'public', 'media-manifest.json')

// 与 src/services/cacheVersion.ts 的 CACHE_VERSION 保持一致（从源码读取，避免两处漂移）
let version = 'v1'
const versionFile = join(root, 'src', 'services', 'cacheVersion.ts')
if (existsSync(versionFile)) {
  const m = readFileSync(versionFile, 'utf8').match(/CACHE_VERSION\s*=\s*'([^']+)'/)
  if (m) version = m[1]
}

/** @type {Record<string, { title: string; description: string }>} */
const GROUP_META = {
  shell: {
    title: '首屏关键资源',
    description: '应用图标、模块封面、场景图与欢迎图，首次打开自动缓存',
  },
  learn: {
    title: '学 · 知识卡片',
    description: '知识卡片封面与朗读音频',
  },
  dishes: {
    title: '吃 · 菜谱封面',
    description: '菜谱图片（无音频）',
  },
  games: {
    title: '玩 · 游戏封面',
    description: '亲子游戏图片（无音频）',
  },
  story: {
    title: '故事 · 封面与朗读',
    description: '故事封面图与故事音频；合集体量较大，可在故事页按系列分批下载',
  },
  poem: {
    title: '古诗蒙学 · 朗读',
    description: '唐诗 / 宋词 / 诗经 / 楚辞 / 蒙学朗读音频',
  },
  voices: {
    title: '配音音色',
    description: '故事剧场角色音色（wav）',
  },
  themed: {
    title: '系列封面',
    description: '故事系列主题封面',
  },
  misc: {
    title: '未引用素材',
    description: '构建残留或设计图源，不参与离线下载',
  },
}

/** 根据站点相对路径（assets/...）判定分组 */
function groupOf(path) {
  if (path.includes('/audio/learn_')) return 'learn'
  if (path.includes('/audio/story_')) return 'story'
  if (path.includes('/audio/poem_')) return 'poem'
  if (path.includes('/covers/learn/')) return 'learn'
  if (path.includes('/covers/dishes/')) return 'dishes'
  if (path.includes('/covers/games/')) return 'games'
  if (path.includes('/covers/ai/')) return 'story'
  if (path.includes('/voices/')) return 'voices'
  if (path.includes('/covers/themed/')) return 'themed'
  if (path.includes('/covers/modules/')) return 'shell'
  if (path.includes('/icons/scenes/')) return 'shell'
  if (path.includes('/icons/')) {
    return path.includes('pwa-source') ? 'misc' : 'shell'
  }
  if (path.includes('/covers/welcome.jpg')) return 'shell'
  return 'misc'
}

/** 递归收集文件 */
function walk(dir, out) {
  if (!existsSync(dir)) return
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) walk(full, out)
    else out.push({ full, size: st.size })
  }
}

const files = []
walk(publicDir, files)

const entries = files.map(({ full, size }) => {
  // 站点相对路径：assets/...
  const rel = relative(join(root, 'public'), full).split(sep).join('/')
  return { path: rel, size, group: groupOf(rel) }
})

/** 分组汇总 */
/** @type {Record<string, { count: number; bytes: number; title: string; description: string }>} */
const groups = {}
for (const [key, meta] of Object.entries(GROUP_META)) {
  const list = entries.filter((e) => e.group === key)
  groups[key] = {
    title: meta.title,
    description: meta.description,
    count: list.length,
    bytes: list.reduce((sum, e) => sum + e.size, 0),
  }
}

const manifest = {
  version,
  generatedAt: new Date().toISOString(),
  groups,
  entries,
}

writeFileSync(outFile, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
console.log(`[media-manifest] ${entries.length} 个资源 → ${relative(root, outFile)}`)
for (const [key, g] of Object.entries(groups)) {
  console.log(`  ${key.padEnd(8)} ${String(g.count).padStart(5)}  ${(g.bytes / 1024 / 1024).toFixed(2)} MB`)
}
