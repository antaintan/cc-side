// 状态区：上下文占用与用量窗口的显示计算（纯函数，测试见 tests/side.test.tsx）

/** 进度条：▆ 约 3/4 格高，比细线粗、又不像整格 █ 那样上下几行连成一片；返回已用、未用两段，未用段淡色画 */
export function bar(percent: number, width = 10): [string, string] {
  const n = Math.max(0, Math.min(width, Math.round((percent / 100) * width)))
  return ['▆'.repeat(n), '▆'.repeat(width - n)]
}

/** 70% 以下绿、90% 以下黄、再往上红 */
export function levelColor(percent: number): 'green' | 'yellow' | 'red' {
  return percent < 70 ? 'green' : percent < 90 ? 'yellow' : 'red'
}

/** 距重置还有多久：「3h15m」「15m」；没有时间或已过返回空串 */
export function resetIn(resetsAt: string | undefined, now: number): string {
  const ms = resetsAt ? Date.parse(resetsAt) - now : NaN
  if (!(ms > 0)) return ''
  const min = Math.ceil(ms / 60000)
  const d = Math.floor(min / 1440)
  const h = Math.floor((min % 1440) / 60)
  const m = min % 60
  return d > 0 ? `${d}d${h}h` : h > 0 ? `${h}h${m}m` : `${m}m`
}

/** claude-opus-5-5 → Opus 5.5；认不出就原样 */
export function modelLabel(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?/.exec(id)
  if (!m) return id
  const name = m[1]!
  return `${name[0]!.toUpperCase()}${name.slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}`
}

/** 已经过去多久：「1d7h」「1h23m」「23m」「<1m」 */
export function elapsed(ms: number): string {
  if (!(ms >= 60000)) return '<1m'
  const min = Math.floor(ms / 60000)
  const d = Math.floor(min / 1440)
  const h = Math.floor((min % 1440) / 60)
  return d > 0 ? `${d}d${h}h` : h > 0 ? `${h}h${min % 60}m` : `${min}m`
}

/** 美元：$4.21，不到一分钱显示 <$0.01 */
export const usd = (n: number) => (n > 0 && n < 0.01 ? '<$0.01' : `$${n.toFixed(2)}`)

/** Context 明细显示阈值（同 claude-hud） */
export const BREAKDOWN_AT = 85

/** 家目录缩写成 ~ */
export function tildify(path: string, home: string): string {
  return home && (path === home || path.startsWith(home + '/')) ? '~' + path.slice(home.length) : path
}

/** 120000 → 120k，1000000 → 1M */
export const kTokens = (n: number) =>
  n >= 1_000_000 ? `${Number((n / 1_000_000).toFixed(1))}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n)

/** 进度条长度：一行里扣掉标签（10 列）与最长的尾巴后剩下的，10~40 列；三条一样长才对齐 */
export const barWidth = (columns: number, tails: string[]) =>
  Math.max(10, Math.min(40, columns - 10 - Math.max(0, ...tails.map(t => t.length))))

/** 用量窗口的显示名（与状态栏一样用英文） */
export const limitLabel = (kind: string) =>
  kind === 'five_hour' ? 'Usage' : kind === 'seven_day' ? 'Weekly' : kind

/** 每小时花费；会话不到 10 分钟不给 */
export const costRate = (usdTotal: number, ms: number) => (ms >= 600e3 ? usdTotal / (ms / 3600e3) : undefined)
