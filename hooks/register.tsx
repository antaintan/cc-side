import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Activity, Agents, Mcp, Repo, Status, Task } from '../types'
import { agentRows, applyTask, countDone, target, toolLabel } from './activity'
import { isBusy, parseStatus, statsLabel } from './git'
import { mergeMcp, parseMcpList, shortName } from './mcp'
import { BREAKDOWN_AT, bar, barWidth, costRate, elapsed, kTokens, levelColor, limitLabel, modelLabel, resetIn, tildify, usd } from './usage'

const PANE = 'cc-side'
// 终端全屏且至少这么宽，侧边栏才停靠在对话区旁边；否则会被放到输入框上方
const DOCK_COLUMNS = 110
const wideEnough = (isFullscreen: boolean | undefined, columns: number | undefined) =>
  isFullscreen === true && (columns ?? 0) >= DOCK_COLUMNS
const repos = atom({ plugin: 'cc-side', key: 'repos' } as const, [], { shape: 'repos-4' })
const expanded = atom({ plugin: 'cc-side', key: 'expanded' } as const, [], { shape: 'expanded-1' })
const mcps = atom({ plugin: 'cc-side', key: 'mcps' } as const, [], { shape: 'mcps-2' })
const where = atom({ plugin: 'cc-side', key: 'where' } as const, { root: '', cwd: '' }, { shape: 'where-1' })
const status = atom({ plugin: 'cc-side', key: 'status' } as const, { model: '', ctxWindow: 0, limits: [], startedAt: 0 } as Status, { shape: 'status-2' })
const activity = atom({ plugin: 'cc-side', key: 'activity' } as const, { running: [], done: [] } as Activity, { shape: 'activity-1' })
const tasks = atom({ plugin: 'cc-side', key: 'tasks' } as const, [] as Task[], { shape: 'tasks-1' })
const agents = atom({ plugin: 'cc-side', key: 'agents' } as const, { active: [], done: 0 } as Agents, { shape: 'agents-1' })
const seen = new Map<string, number>() // 子代理第一次出现的时间；重载后从头算
const current = new Map<string, { id: string; tool: string; target: string }>() // 子代理正在调用的工具；重载后清空


// 仓库列表按打开的目录（项目根）列：它本身是仓库就只看它，否则看下一级里的各个仓库（多仓库工作区这种布局）；
// shell 里 cd 进某个子仓库不改变列表，只改变状态区的分支
async function scanRepos($: EngineInterface): Promise<{ list: Repo[]; branch: Status['branch'] }> {
  const [root, cwd] = await Promise.all([$.session.root(), $.session.cwd()])
  const toplevel = async (dir: string) => {
    const r = await $.process.run(['git', 'rev-parse', '--show-toplevel'], { cwd: dir }).catch(() => undefined)
    return r && r.exitCode === 0 ? r.stdout.trim() : ''
  }
  const [rootTop, cwdTop] = await Promise.all([toplevel(root), toplevel(cwd)])
  const dirs = rootTop
    ? [rootTop]
    : (await $.process.run(['find', root, '-mindepth', '2', '-maxdepth', '2', '-name', '.git'])).stdout
        .split('\n')
        .filter(Boolean)
        .map(p => p.replace(/\/\.git$/, ''))
        .sort()
  if (cwdTop && !dirs.includes(cwdTop)) dirs.push(cwdTop) // 工作目录在项目根以外的仓库里：只为分支多扫这一个
  const out: Repo[] = []
  let x: Repo | undefined
  for (const dir of dirs) {
    const r = await $.process.run(['git', 'status', '--porcelain', '-b'], { cwd: dir })
    if (r.exitCode !== 0) continue
    const repo = parseStatus(dir, r.stdout)
    if (dir === cwdTop) x = repo
    if (dir === rootTop || !rootTop && dir.startsWith(root + '/')) out.push(repo)
  }
  const branch = x && { repo: cwdTop.slice(cwdTop.lastIndexOf('/') + 1), name: x.branch, dirty: x.changed > 0, ahead: x.ahead, behind: x.behind }
  return { list: out, branch }
}

// 配置了哪些：`claude mcp list`（会逐个探活、较慢，只在启动与点「刷新」时跑）
let configured: { name: string; health: string }[] = []
async function loadMcpConfig($: EngineInterface) {
  const r = await $.process.run(['claude', 'mcp', 'list'], { cwd: await $.session.cwd(), timeoutMs: 90000 })
  configured = parseMcpList(r.stdout)
  await refreshMcp($)
}

// 本会话的状态：按工具清单判断，口径同 /mcp（见 mergeMcp）
async function refreshMcp($: EngineInterface) {
  const names = (await $.tool.list()).filter(t => t.mcp).map(t => t.name)
  const next: Mcp[] = mergeMcp(configured, names)
  await update($, mcps, () => next)
}

// 顶部：打开的目录与当前工作目录（shell 里 cd 会动工作目录，项目根不动）
async function refreshWhere($: EngineInterface) {
  const [root, cwd] = await Promise.all([$.session.root(), $.session.cwd()])
  await update($, where, w => (w.root === root && w.cwd === cwd ? w : { root, cwd }))
}

// 状态区：与状态栏同一来源，调用不花钱；session.measure 在数字变化时也会推过来
async function refreshStatus($: EngineInterface) {
  const [u, model] = await Promise.all([$.session.usage(), $.session.model()])
  // 明细要另算一次（summary 是本地估算，不调接口），只在快满时取
  const full = (u.context.percent ?? 0) >= BREAKDOWN_AT
    ? await $.session.usage({ breakdown: 'summary' }).catch(() => undefined)
    : undefined
  const breakdown = full?.context.breakdown?.categories
    .filter(c => !c.isDeferred && c.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, 4)
    .map(c => ({ name: c.name, tokens: c.tokens }))
  await update($, status, s => ({
    ...s,
    model,
    ctxPercent: u.context.percent,
    ctxTokens: u.context.tokens,
    ctxWindow: u.context.window,
    limits: u.rateLimits.map(l => ({ kind: l.kind, percentUsed: l.percentUsed, resetsAt: l.resetsAt })),
    startedAt: u.startedAt,
    costUsd: u.cost?.usd,
    breakdown,
  }))
}

async function refresh($: EngineInterface) {
  void refreshMcp($)
  void refreshWhere($)
  void refreshStatus($)
  void refreshAgents($)
  const { list, branch } = await scanRepos($)
  await update($, repos, () => list)
  await update($, status, s => ({ ...s, branch }))
}

// 2 秒内多次触发只扫一次，挡住连续 Bash / Edit 时反复对十几个仓库跑 git
let pending: Timer | undefined
function refreshSoon($: EngineInterface) {
  if (pending) return
  pending = $.clock.after(2000, () => { pending = undefined; void refresh($) })
}

async function refreshAgents($: EngineInterface) {
  const list = await $.agent.list()
  const now = Date.now()
  await update($, agents, () => agentRows(list, seen, now, current))
}

const CHANGES = new Set(['Bash', 'Edit', 'Write', 'NotebookEdit'])
const TASK_TOOLS = new Set(['TaskCreate', 'TaskUpdate', 'TodoWrite'])

const STATE: Record<NonNullable<Status['turnState']>, [string, string, string]> = {
  busy: ['●', 'green', 'working'],
  idle: ['◌', 'gray', 'idle'],
  perm: ['⚠', 'yellow', 'needs permission'],
}

function setTurn($: EngineInterface, turnState: NonNullable<Status['turnState']>, extra: Partial<Status> = {}) {
  void update($, status, s => ({ ...s, turnState, turnSince: Date.now(), ...extra }))
}

export const register: Register = (on, options) => {
  // mode：all 状态条 + 侧边栏（默认）/ status 只有输入框上方的状态条 / side 只有侧边栏
  const mode = options.mode === 'status' || options.mode === 'side' ? options.mode : 'all'
  const showSide = mode !== 'status'
  const showBar = mode !== 'side'
  // 窄屏时侧边栏会被放到输入框上方（inline），那样挤占对话区：关掉它，等终端变宽再打开
  let hiddenNarrow = false

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({ name: 'side', description: 'Open the side panel (folder / status / MCP / git)' })
    if (showSide) void $.ui.open({ id: PANE, title: 'cc-side' })
    void refresh($)
    void loadMcpConfig($)
    // 15 秒轮询一次 git；仓库多到卡顿再改成按工具调用触发
    $.clock.every(15000, () => refresh($)) // 顺带让重置倒计时、会话时长每 15 秒走一次
    return started
  })

  on('command.run', { command: 'side' }, async ($, e) => {
    if (!wideEnough(e.presentation.isFullscreen, e.presentation.columns)) {
      return { text: `终端不够宽（需全屏且至少 ${DOCK_COLUMNS} 列），侧边栏先隐藏；状态信息见输入框下方的状态条。` }
    }
    await $.ui.open({ id: PANE, title: 'cc-side' })
    void refresh($)
    return { text: 'Side panel opened.' }
  })

  on('session.measure', async ($, e, next) => {
    void refreshStatus($)
    return next(e)
  })

  // 主会话状态：开始一轮 = 工作中，结束 = 空闲，弹授权框 = 等待授权
  on('turn.start', async ($, e, next) => {
    if (!e.agentId) setTurn($, 'busy')
    return next(e)
  })
  on('turn.complete', async ($, e, next) => {
    if (!e.agentId) setTurn($, 'idle')
    return next(e)
  })
  on('classic.Notification', async ($, e, next) => {
    if (e.notification_type === 'permission_prompt') setTurn($, 'perm')
    return next(e)
  })
  on('session.compact', async ($, e, next) => {
    if (!e.agentId) void update($, status, s => ({ ...s, compactions: (s.compactions ?? 0) + 1 }))
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const main = !e.agentId
    if (main) {
      const row = { id: e.tool_use_id, tool: e.tool, target: target(e as Record<string, unknown>) }
      void update($, activity, a => ({ ...a, running: [...a.running, row] }))
    }
    if (e.agentId) {
      current.set(e.agentId, { id: e.tool_use_id, tool: e.tool, target: target(e as Record<string, unknown>) })
      void refreshAgents($)
    }
    let ran: Awaited<ReturnType<typeof next>> | undefined
    try {
      ran = await next(e)
      return ran
    } finally {
      if (main) void update($, activity, a => countDone(a, e.tool_use_id, e.tool))
      // 并行调用时只清自己那次，后开始的那次还在跑就留着
      if (e.agentId && current.get(e.agentId)?.id === e.tool_use_id) current.delete(e.agentId)
      if (TASK_TOOLS.has(e.tool) && ran && !ran.deny && !ran.isError) {
        const result = ran.result
        void update($, tasks, list => applyTask(list, e as { tool: string }, result))
      }
      if (CHANGES.has(e.tool)) refreshSoon($)
      // 授权框答完、工具跑完：回到工作中
      if (main) void update($, status, s => (s.turnState === 'perm' ? { ...s, turnState: 'busy' as const, turnSince: Date.now() } : s))
      void refreshAgents($)
    }
  }).catch(($, e, next) => next(e)) // 刷新失败不能挡住工具调用

  // 状态条（mode 为 all / status）：输入框下面，引擎的提示行（auto mode on / ? for shortcuts）之下两行，
  // 内容同侧边栏的 Status
  if (showBar || showSide) on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    // 终端宽度一变，提示行就重画一次：借它在窄屏收起侧边栏后、变宽时重新打开
    if (hiddenNarrow && wideEnough(e.viewport?.isFullscreen, e.viewport?.columns)) {
      hiddenNarrow = false
      void $.ui.open({ id: PANE, title: 'cc-side' })
    }
    if (!showBar) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    // 终端上「▸▸ auto mode on」与提示行同处一行：交回引擎的节点时整行占满宽度，且引擎总把它画在最上面，
    // 插件放不到它上面；自己画文字的话状态条只能挤在右侧那一格，左边空一大块（2026-11-25 试过）
    const hint = await next(e)
    const [st, w] = await Promise.all([read($, status), read($, where)])
    if (!st.model) return hint
    const home = (await $.env.get('HOME').catch(() => undefined)) ?? ''
    const now = Date.now()
    const sep = <Text dimColor> │ </Text>
    const ctx = st.ctxPercent
    const ctxBar = ctx === undefined ? ['', ''] : bar(ctx, 10)
    const rate = st.costUsd !== undefined && st.startedAt > 0 ? costRate(st.costUsd, now - st.startedAt) : undefined
    return (
      <Box flexDirection="column">
        {hint}
        <Text wrap="wrap">
          <Text color="cyan">[{modelLabel(st.model)}]</Text>
          {st.turnState && <Text color={STATE[st.turnState][1]}> {STATE[st.turnState][0]} {STATE[st.turnState][2]}</Text>}
          {st.turnState && st.turnState !== 'idle' && st.turnSince && <Text dimColor> {elapsed(now - st.turnSince)}</Text>}
          {st.branch && sep}
          {st.branch && <Text color="magenta">{st.branch.name}</Text>}
          {st.branch?.dirty && <Text color="yellow">*</Text>}
          {st.branch && st.branch.ahead > 0 && <Text color="cyan"> ↑{st.branch.ahead}</Text>}
          {st.branch && st.branch.behind > 0 && <Text color="cyan"> ↓{st.branch.behind}</Text>}
          {st.branch && <Text dimColor> {st.branch.repo}</Text>}
          {w.root !== '' && sep}
          {w.root !== '' && <Text><Text dimColor>Base </Text>{w.root.slice(w.root.lastIndexOf('/') + 1)}</Text>}
          {w.cwd !== '' && sep}
          {w.cwd !== '' && <Text><Text dimColor>CWD </Text><Text color={w.cwd === w.root ? undefined : 'cyan'}>{tildify(w.cwd, home)}</Text></Text>}
        </Text>
        <Text wrap="wrap">
          {ctx === undefined ? <Text dimColor>Context waiting for the first reply</Text> : (
            <Text>
              <Text dimColor>Context </Text><Text color={levelColor(ctx)}>{ctxBar[0]}</Text><Text dimColor>{ctxBar[1]}</Text><Text color={levelColor(ctx)}> {Math.round(ctx)}%</Text>
              {st.ctxTokens !== undefined && <Text dimColor> {kTokens(st.ctxTokens)}/{kTokens(st.ctxWindow)}</Text>}
              {(st.compactions ?? 0) > 0 && <Text color="yellow"> ⇊{st.compactions}</Text>}
            </Text>
          )}
          {st.limits.map(l => {
            const c = l.percentUsed < 70 ? 'blue' : levelColor(l.percentUsed)
            const lb = bar(l.percentUsed, 10)
            const left = resetIn(l.resetsAt, now)
            return (
              <Text>
                {sep}<Text dimColor>{limitLabel(l.kind)} </Text><Text color={c}>{lb[0]}</Text><Text dimColor>{lb[1]}</Text><Text color={c}> {Math.round(l.percentUsed)}%</Text>
                {left && <Text dimColor> {left} ⟳</Text>}
              </Text>
            )
          })}
          {st.startedAt > 0 && sep}
          {st.startedAt > 0 && <Text dimColor>{elapsed(now - st.startedAt)}{st.costUsd !== undefined ? ` ${usd(st.costUsd)}` : ''}{rate !== undefined ? ` · ${usd(rate)}/h` : ''}</Text>}
        </Text>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    if (e.props.placement === 'inline') {
      hiddenNarrow = true
      void $.ui.close({ id: PANE })
      return <Text>{''}</Text>
    }
    const [r, open, m, st, act, tl, ag] = await Promise.all([
      read($, repos), read($, expanded), read($, mcps), read($, status), read($, activity), read($, tasks), read($, agents),
    ])
    const w = await read($, where)
    const home = (await $.env.get('HOME').catch(() => undefined)) ?? ''
    const now = Date.now()
    const live = m.filter(x => x.state === 'connected')
    // 各行进度条后面的文字，先算出来好定进度条长度
    const ctxTail = st.ctxPercent === undefined ? '' :
      ` ${Math.round(st.ctxPercent)}%` + (st.ctxTokens !== undefined ? `  ${kTokens(st.ctxTokens)} / ${kTokens(st.ctxWindow)}` : '')
    const limitTail = (l: Status['limits'][number]) => {
      const left = resetIn(l.resetsAt, now)
      return ` ${Math.round(l.percentUsed)}%` + (left ? `  ${left} ⟳` : '')
    }
    // 进度条长度按旧文案「  (resets in X)」量，换成「X ⟳」后条不变长（多 10 列）
    const bw = barWidth(e.props.bodyColumns, [ctxTail, ...st.limits.map(l => limitTail(l) + (resetIn(l.resetsAt, now) ? ' '.repeat(10) : ''))])
    const toggle = (name: string) =>
      void update($, expanded, list => (list.includes(name) ? list.filter(n => n !== name) : [...list, name]))
    const ctxBar = st.ctxPercent === undefined ? ['', ''] : bar(st.ctxPercent, bw)
    const rate = st.costUsd !== undefined && st.startedAt > 0 ? costRate(st.costUsd, now - st.startedAt) : undefined
    const doneTasks = tl.filter(t => t.status === 'completed').length
    const busy = r.filter(isBusy)
    const quiet = r.filter(x => !isBusy(x))

    return (
      <Box flexDirection="column">
        {w.root !== '' && (
          <Box flexDirection="column">
            <Text bold>Folder</Text>
            <Text>{'  '}<Text dimColor>Base    </Text>{w.root.slice(w.root.lastIndexOf('/') + 1)}</Text>
            <Text>{'  '}<Text dimColor>CWD     </Text><Text color={w.cwd === w.root ? undefined : 'cyan'}>{tildify(w.cwd, home)}</Text></Text>
            {!showBar && <Text> </Text>}{/* 下面各块自带前置空行，只有 Status 没有 */}
          </Box>
        )}
        {/* 有状态条时 Status 与它重复，只在 mode=side 显示 */}
        {!showBar && <Text bold>Status</Text>}
        {!showBar && <Box flexDirection="column">
          {st.model && (
            <Text>
              {'  '}<Text dimColor>Model   </Text>{modelLabel(st.model)}
              {st.turnState && <Text color={STATE[st.turnState][1]}>  {STATE[st.turnState][0]} {STATE[st.turnState][2]}</Text>}
              {st.turnState && st.turnState !== 'idle' && st.turnSince && <Text dimColor> {elapsed(now - st.turnSince)}</Text>}
            </Text>
          )}
          {st.model && !st.branch && w.cwd !== '' && (
            <Text>{'  '}<Text dimColor>Branch  </Text>{w.cwd.slice(w.cwd.lastIndexOf('/') + 1)}<Text dimColor>  (no git)</Text></Text>
          )}
          {st.branch && (
            <Text>
              {'  '}<Text dimColor>Branch  </Text><Text color="magenta">{st.branch.name}</Text>
              {st.branch.dirty && <Text color="yellow">*</Text>}
              {st.branch.ahead > 0 && <Text color="cyan"> ↑{st.branch.ahead}</Text>}
              {st.branch.behind > 0 && <Text color="cyan"> ↓{st.branch.behind}</Text>}
              <Text dimColor>  {st.branch.repo}</Text>
            </Text>
          )}
          {st.ctxPercent === undefined ? (
            <Text dimColor>  Context waiting for the first reply</Text>
          ) : (
            <Text>
              {'  '}<Text dimColor>Context </Text><Text color={levelColor(st.ctxPercent)}>{ctxBar[0]}</Text><Text dimColor>{ctxBar[1]}</Text><Text color={levelColor(st.ctxPercent)}> {Math.round(st.ctxPercent)}%</Text>
              {st.ctxTokens !== undefined && <Text dimColor>  {kTokens(st.ctxTokens)} / {kTokens(st.ctxWindow)}</Text>}
              {(st.compactions ?? 0) > 0 && <Text color="yellow">  ⇊{st.compactions}</Text>}
            </Text>
          )}
          {st.breakdown?.map(c => (
            <Text dimColor>{'          '}└ {c.name} {kTokens(c.tokens)}</Text>
          ))}
          {st.limits.map(l => {
            const left = resetIn(l.resetsAt, now)
            const lb = bar(l.percentUsed, bw)
            const c = l.percentUsed < 70 ? 'blue' : levelColor(l.percentUsed)
            return (
              <Text>
                {'  '}<Text dimColor>{limitLabel(l.kind).padEnd(7)} </Text>
                <Text color={c}>{lb[0]}</Text><Text dimColor>{lb[1]}</Text><Text color={c}> {Math.round(l.percentUsed)}%</Text>
                {left && <Text dimColor>  {left} ⟳</Text>}
              </Text>
            )
          })}
          {st.startedAt > 0 && (
            <Text>
              {'  '}<Text dimColor>Session </Text>{elapsed(now - st.startedAt)}
              {st.costUsd !== undefined && <Text dimColor>  {usd(st.costUsd)}</Text>}
              {rate !== undefined && <Text dimColor> · {usd(rate)}/h</Text>}
            </Text>
          )}
        </Box>}
        {tl.length > 0 && (
          <Box flexDirection="column">
            <Text> </Text>
            <Text bold>Tasks <Text color={doneTasks === tl.length ? 'green' : undefined}>{doneTasks}/{tl.length}</Text></Text>
            {tl.filter(t => t.status === 'in_progress').slice(0, 3).map(t => (
              <Text>  <Text color="cyan">◐</Text> {t.active || t.subject}</Text>
            ))}
            {doneTasks === tl.length && <Text dimColor>  ✓ all done</Text>}
          </Box>
        )}
        <Text> </Text>
        <Box flexDirection="row" gap={1}>
          <Text bold>MCP ({live.length} connected)</Text>
          <Button key="mcp:reload" plain dimColor onPress={() => void loadMcpConfig($)}>Refresh</Button>
        </Box>
        {/* 只列真正连上的；需要登录、没连上的去 /mcp 看 */}
        {m.length === 0 && <Text dimColor>  Loading…</Text>}
        {m.length > 0 && live.length === 0 && <Text dimColor>  No connected servers (see /mcp)</Text>}
        {live.map(x => (
          <Text>  <Text color="green">●</Text> {shortName(x.name)}<Text dimColor> · {x.tools} {x.tools === 1 ? 'tool' : 'tools'}</Text></Text>
        ))}
        <Text> </Text>
        <Text bold>Git</Text>
        {r.length === 0 && <Text dimColor>  No repositories</Text>}
        {busy.map(x => {
          const isOpen = x.changed > 0 && open.includes(x.name)
          const info =
            (x.branch === 'main' ? '' : ` · ${x.branch}`) +
            (x.changed > 0 ? ` · ${statsLabel(x.stats)}` : '') +
            (x.ahead > 0 ? ` · ↑${x.ahead} unpushed` : '') +
            (x.behind > 0 ? ` · ↓${x.behind}` : '')
          return (
            <Box flexDirection="column">
              {x.changed > 0 ? (
                <Button key={`repo:${x.name}`} plain onPress={() => toggle(x.name)}>
                  {'  '}<Text color="yellow">●</Text>{` ${x.name}`}<Text dimColor>{info} {isOpen ? '▾' : '▸'}</Text>
                </Button>
              ) : (
                <Text>  ○ {x.name}<Text dimColor>{info}</Text></Text>
              )}
              {isOpen && x.files.map(line => <Text dimColor>      {line}</Text>)}
              {isOpen && x.changed > x.files.length && (
                <Text dimColor>      …{x.changed - x.files.length} more</Text>
              )}
            </Box>
          )
        })}
        {quiet.length > 0 && <Text>  <Text color="green">●</Text><Text dimColor> {quiet.length} more clean (main)</Text></Text>}
        {(act.running.length > 0 || act.done.length > 0) && (
          <Box flexDirection="column">
            <Text> </Text>
            <Text bold>Activity</Text>
            {act.running.slice(-3).map(x => (
              <Text>  <Text color="yellow">◐</Text> {toolLabel(x.tool)}<Text dimColor> {x.target}</Text></Text>
            ))}
            {/* 每类一行，工具名补齐到同宽，次数对齐 */}
            {act.done.slice(0, 4).map(d => (
              <Text dimColor>  ✓ {toolLabel(d.tool).padEnd(Math.max(...act.done.slice(0, 4).map(x => toolLabel(x.tool).length)))}  ×{d.count}</Text>
            ))}
          </Box>
        )}
        {(ag.active.length > 0 || ag.done > 0) && (
          <Box flexDirection="column">
            <Text> </Text>
            <Text bold>Agents ({ag.active.length} running)</Text>
            {ag.active.map(a => (
              <Box flexDirection="column">
                <Text>  <Text color="cyan">◐</Text> <Text color="magenta">{a.type}</Text>{a.model && <Text color="cyan"> [{a.model}]</Text>} {a.description}<Text dimColor>  {elapsed(now - a.since)}</Text></Text>
                {a.tool && <Text>    <Text color="yellow">└</Text> {a.tool}<Text dimColor> {a.target}</Text></Text>}
              </Box>
            ))}
            {ag.done > 0 && <Text dimColor>  ✓ {ag.done} done</Text>}
          </Box>
        )}
      </Box>
    )
  })
}
