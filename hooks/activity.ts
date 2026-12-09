// 工具活动、任务清单、子代理的纯函数（测试见 tests/side.test.tsx）
import type { Activity, Agents, Task } from '../types'
import { modelLabel } from './usage'

/** 一次调用的对象：文件取文件名，其余取命令 / 模式 / 网址，压成一行最多 40 字 */
export function target(e: Record<string, unknown>): string {
  const v = [e.file_path, e.notebook_path, e.pattern, e.command, e.url, e.query, e.description, e.path].find(x => typeof x === 'string' && x !== '')
  const s = typeof v === 'string' ? v : ''
  const one = (s.startsWith('/') && !s.includes(' ') ? s.slice(s.lastIndexOf('/') + 1) : s).replace(/\s+/g, ' ').trim()
  return one.length > 40 ? one.slice(0, 39) + '…' : one
}

/** 完成一次：计数加一，按次数从多到少 */
export function countDone(a: Activity, id: string, tool: string): Activity {
  const has = a.done.some(d => d.tool === tool)
  const done = (has ? a.done.map(d => (d.tool === tool ? { ...d, count: d.count + 1 } : d)) : [...a.done, { tool, count: 1 }])
    .sort((x, y) => y.count - x.count)
  return { running: a.running.filter(r => r.id !== id), done }
}

type Call = { tool: string; [k: string]: unknown }

/** 任务工具调用 → 新清单；result 是工具的返回（TaskCreate 的 task.id 只在返回里） */
export function applyTask(tasks: Task[], e: Call, result: unknown): Task[] {
  if (e.tool === 'TodoWrite' && Array.isArray(e.todos)) {
    return (e.todos as { content: string; status: Task['status']; activeForm?: string }[])
      .map((t, i) => ({ id: `todo:${i}`, subject: t.content, status: t.status, active: t.activeForm }))
  }
  if (e.tool === 'TaskCreate') {
    const id = (result as { task?: { id?: string } } | undefined)?.task?.id
    if (!id) return tasks
    return [...tasks.filter(t => t.id !== id), { id, subject: String(e.subject ?? ''), status: 'pending', active: e.activeForm as string | undefined }]
  }
  if (e.tool === 'TaskUpdate') {
    const id = String(e.taskId ?? '')
    if (e.status === 'deleted') return tasks.filter(t => t.id !== id)
    return tasks.map(t => t.id !== id ? t : {
      ...t,
      ...(typeof e.subject === 'string' && { subject: e.subject }),
      ...(typeof e.activeForm === 'string' && { active: e.activeForm }),
      ...(e.status === 'pending' || e.status === 'in_progress' || e.status === 'completed' ? { status: e.status } : {}),
    })
  }
  return tasks
}

const ACTIVE = new Set(['pending', 'running', 'waiting'])
const DONE = new Set(['completed', 'failed', 'killed'])

/** $.agent.list() → 进行中逐个列、结束的计数；seen 记第一次看到的时间（就地写入） */
/** current：子代理 id → 它最近开始、还没结束的那次工具调用 */
export function agentRows(
  list: { id: string; description: string; type: string; status: string; model?: string }[],
  seen: Map<string, number>,
  now: number,
  current: Map<string, { id: string; tool: string; target: string }> = new Map(),
): Agents {
  for (const a of list) if (!seen.has(a.id)) seen.set(a.id, now)
  return {
    active: list.filter(a => ACTIVE.has(a.status)).map(a => {
      const row = { id: a.id, description: a.description, type: a.type, status: a.status, since: seen.get(a.id) ?? now, ...(a.model && { model: modelLabel(a.model) }) }
      const c = current.get(a.id)
      return c ? { ...row, tool: toolLabel(c.tool), target: c.target } : row
    }),
    done: list.filter(a => DONE.has(a.status)).length,
  }
}

// Activity 行的工具名：MCP 工具去掉 mcp__<服务>__ 前缀，超过 18 字截断。
// 侧边栏窄，按最长名补齐时一个长 MCP 名会把每行都撑爆、×N 折到下一行。
export const TOOL_LABEL_MAX = 18
export function toolLabel(tool: string): string {
  const name = tool.startsWith('mcp__') ? tool.split('__').slice(2).join('__') || tool : tool
  return name.length > TOOL_LABEL_MAX ? name.slice(0, TOOL_LABEL_MAX - 1) + '…' : name
}
