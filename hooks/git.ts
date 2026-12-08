import type { FileStats, Repo } from '../types'

// `git status --porcelain -b` 的输出 → Repo；首行形如 "## main...origin/main [ahead 1, behind 2]"
export function parseStatus(dir: string, stdout: string): Repo {
  const [head = '', ...rest] = stdout.split('\n')
  return {
    name: dir.slice(dir.lastIndexOf('/') + 1),
    branch: head.replace(/^## /, '').replace(/\.\.\..*$/, '').replace(/ \[.*$/, ''),
    changed: rest.filter(Boolean).length,
    ahead: Number(/ahead (\d+)/.exec(head)?.[1] ?? 0),
    behind: Number(/behind (\d+)/.exec(head)?.[1] ?? 0),
    files: rest.filter(Boolean).slice(0, 30), // 只留前 30 行，展开时看个大概够用
    stats: fileStats(rest.filter(Boolean)),
  }
}

export const isBusy = (x: Repo) => x.changed > 0 || x.ahead > 0 || x.behind > 0 || x.branch !== 'main'

/** porcelain 每行前两列是 XY 状态码：?? 未跟踪，含 D 删除，含 A 新增，其余算修改 */
export function fileStats(lines: string[]): FileStats {
  const s = { m: 0, a: 0, d: 0, u: 0 }
  for (const l of lines) {
    const xy = l.slice(0, 2)
    if (xy === '??') s.u++
    else if (xy.includes('D')) s.d++
    else if (xy.includes('A')) s.a++
    else s.m++
  }
  return s
}

/** 「!3 +1 ✘1 ?2」，为 0 的不显示 */
export const statsLabel = (s: FileStats) =>
  [s.m && `!${s.m}`, s.a && `+${s.a}`, s.d && `✘${s.d}`, s.u && `?${s.u}`].filter(Boolean).join(' ')
