/** 改动按类型计数（同 claude-hud）：! 修改 / + 新增 / ✘ 删除 / ? 未跟踪 */
export type FileStats = { m: number; a: number; d: number; u: number }
export type Repo = { name: string; branch: string; changed: number; ahead: number; behind: number; files: string[]; stats: FileStats }
/** 工具活动：进行中的调用，与本会话各工具完成次数（只算主会话，不含子代理） */
export type Activity = { running: { id: string; tool: string; target: string }[]; done: { tool: string; count: number }[] }
/** 任务清单（TaskCreate / TaskUpdate 或 TodoWrite） */
export type Task = { id: string; subject: string; status: 'pending' | 'in_progress' | 'completed'; active?: string }
/** 子代理：进行中的逐个列（tool / target 为它正在调用的工具），结束的只计数；since 为面板第一次看到它的时间 */
export type Agents = { active: { id: string; description: string; type: string; status: string; since: number; model?: string; tool?: string; target?: string }[]; done: number }
/** MCP 服务器（口径同 /mcp）：connected 已连接 / auth 需要登录 / failed 配置了但没连上 */
export type Mcp = { name: string; state: 'connected' | 'auth' | 'failed'; tools: number; health: string }
/** 状态区：模型、上下文占用、用量窗口（与状态栏同源：$.session.usage） */
export type Status = {
  model: string
  ctxPercent?: number
  ctxTokens?: number
  ctxWindow: number
  limits: { kind: string; percentUsed: number; resetsAt?: string }[]
  /** 当前工作目录所在仓库的分支；不在仓库里为空 */
  branch?: { repo: string; name: string; dirty: boolean; ahead: number; behind: number }
  /** 会话开始时间（毫秒） */
  startedAt: number
  /** 本会话花费（美元）；宿主不记账时没有 */
  costUsd?: number
  /** Context 超过 85% 时的明细（本地估算，取最大的几项） */
  breakdown?: { name: string; tokens: number }[]
  /** 本会话压缩了几次（session.compact，只算主会话） */
  compactions?: number
  /** 主会话当前状态：工作中 / 空闲 / 等待授权，及从何时起 */
  turnState?: 'busy' | 'idle' | 'perm'
  turnSince?: number
}

declare module 'claude-code' {
  interface PluginState {
    'cc-side': {
      repos: Shaped<Repo[]>
      expanded: Shaped<string[]>
      mcps: Shaped<Mcp[]>
      status: Shaped<Status>
      activity: Shaped<Activity>
      tasks: Shaped<Task[]>
      agents: Shaped<Agents>
      /** 顶部：打开的目录（项目根）与当前工作目录，绝对路径 */
      where: Shaped<{ root: string; cwd: string }>
    }
  }
}
