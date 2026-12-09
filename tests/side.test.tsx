import { expect, test } from 'claude-code/testing'
import type { Activity } from '../types'

import { toolLabel, agentRows, applyTask, countDone, target } from '../hooks/activity'
import { fileStats, isBusy, parseStatus, statsLabel } from '../hooks/git'
import { mergeMcp, parseMcpList, shortName, toolKey } from '../hooks/mcp'
import { bar, barWidth, costRate, elapsed, kTokens, levelColor, modelLabel, resetIn, tildify, usd } from '../hooks/usage'

const PANE = {
  plugin: 'cc-side', component: 'Pane', requestId: 'cc-side', surface: 'terminal',
  props: { title: 'cc-side', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

test('panel shows the Git section and no session file list', async ($, on) => {
  on('session.cwd', () => ({ value: '/w' }))
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /本会话改动/ })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /^Git$/ }))?.text).toBe('Git')
  await ui.unmount()
})

test('解析 git 状态：未推送、落后、改动数、分支名', () => {
  const a = parseStatus('/w/api', '## main...origin/main [ahead 2, behind 1]\n M a.go\n?? b.go\n')
  expect(a).toEqual({ name: 'api', branch: 'main', changed: 2, ahead: 2, behind: 1, files: [' M a.go', '?? b.go'], stats: { m: 1, a: 0, d: 0, u: 1 } })
  const b = parseStatus('/w/docs', '## feat/x\n')
  expect(b).toEqual({ name: 'docs', branch: 'feat/x', changed: 0, ahead: 0, behind: 0, files: [], stats: { m: 0, a: 0, d: 0, u: 0 } })
  expect(isBusy(b)).toBe(true)
  expect(isBusy(parseStatus('/w/job', '## main...origin/main\n'))).toBe(false)
})

test('解析 claude mcp list', () => {
  const out = [
    'Checking MCP server health…',
    '',
    'claude.ai Gmail: https://gmailmcp.googleapis.com/mcp/v1 - ✔ Connected',
    'plugin:context7:context7: https://mcp.context7.com/mcp (HTTP) - ✗ Failed to connect',
    'serena: uvx --from git+https://x serena start - ! Needs authentication',
  ].join('\n')
  expect(parseMcpList(out)).toEqual([
    { name: 'claude.ai Gmail', health: '' },
    { name: 'plugin:context7:context7', health: 'Failed to connect' },
    { name: 'serena', health: 'Needs authentication' },
  ])
  expect(toolKey('claude.ai Gmail')).toBe('claude_ai_Gmail')
  expect(shortName('plugin:context7:context7')).toBe('context7')
})

test('状态区：进度条、颜色、重置倒计时、模型名', () => {
  expect(bar(52)).toEqual(['▆▆▆▆▆', '▆▆▆▆▆'])
  expect(bar(0)).toEqual(['', '▆▆▆▆▆▆▆▆▆▆'])
  expect(bar(130)).toEqual(['▆▆▆▆▆▆▆▆▆▆', ''])
  expect([levelColor(52), levelColor(75), levelColor(95)]).toEqual(['green', 'yellow', 'red'])
  const now = Date.parse('2026-11-21T12:00:00Z')
  expect(resetIn('2026-11-21T15:15:00Z', now)).toBe('3h15m')
  expect(resetIn('2026-11-21T12:10:00Z', now)).toBe('10m')
  expect(resetIn('2026-11-24T13:00:00Z', now)).toBe('3d1h')
  expect(resetIn('2026-11-21T11:00:00Z', now)).toBe('')
  expect(resetIn(undefined, now)).toBe('')
  expect(modelLabel('claude-opus-5-5')).toBe('Opus 5.5')
  expect(modelLabel('claude-fable-5-1')).toBe('Fable 5.1')
  expect(modelLabel('gpt-x')).toBe('gpt-x')
  expect(kTokens(104000)).toBe('104k')
  expect(kTokens(1000000)).toBe('1M')
  expect(barWidth(60, [' 55%  547k / 1M', ' 6%  (resets in 3h 5m)'])).toBe(28)
  expect(barWidth(30, [' 6%  (resets in 3h 5m)'])).toBe(10)
  expect(barWidth(200, [' 5%'])).toBe(40)
  expect(bar(50, 20)).toEqual(['▆▆▆▆▆▆▆▆▆▆', '▆▆▆▆▆▆▆▆▆▆'])
})

test('顶部路径：家目录缩写成 ~', () => {
  expect(tildify('/Users/a/p/demo', '/Users/a')).toBe('~/p/demo')
  expect(tildify('/Users/a', '/Users/a')).toBe('~')
  expect(tildify('/Users/ab/x', '/Users/a')).toBe('/Users/ab/x')
  expect(tildify('/tmp/x', '')).toBe('/tmp/x')
})

test('Session 行：时长与花费', () => {
  expect(elapsed(30_000)).toBe('<1m')
  expect(elapsed(23 * 60_000)).toBe('23m')
  expect(elapsed(83 * 60_000)).toBe('1h23m')
  expect(elapsed((31 * 60 + 24) * 60_000)).toBe('1d7h')
  expect(usd(4.214)).toBe('$4.21')
  expect(usd(0.004)).toBe('<$0.01')
  expect(usd(0)).toBe('$0.00')
})

test('MCP 状态口径同 /mcp：只有登录工具 = 需要登录，内置服务器补进来', () => {
  const configured = [
    { name: 'claude.ai Gmail', health: '' },
    { name: 'serena', health: '' },
    { name: 'plugin:context7:context7', health: 'Failed to connect' },
  ]
  const tools = [
    'mcp__claude_ai_Gmail__authenticate', 'mcp__claude_ai_Gmail__complete_authentication',
    'mcp__serena__find_symbol', 'mcp__serena__read_memory',
    'mcp__claude-in-chrome__navigate', 'mcp__claude-in-chrome__computer', 'mcp__claude-in-chrome__read_page',
    'Bash',
  ]
  expect(mergeMcp(configured, tools)).toEqual([
    { name: 'claude.ai Gmail', state: 'auth', tools: 0, health: '' },
    { name: 'serena', state: 'connected', tools: 2, health: '' },
    { name: 'plugin:context7:context7', state: 'failed', tools: 0, health: 'Failed to connect' },
    { name: 'claude-in-chrome', state: 'connected', tools: 3, health: '' },
  ])
})

test('改动按类型计数：! + ✘ ?', () => {
  const st = fileStats([' M a', 'M  b', 'A  c', 'AM d', ' D e', 'D  f', '?? g', 'R  h -> i'])
  expect(st).toEqual({ m: 3, a: 2, d: 2, u: 1 })
  expect(statsLabel(st)).toBe('!3 +2 ✘2 ?1')
  expect(statsLabel({ m: 0, a: 0, d: 0, u: 2 })).toBe('?2')
})

test('工具活动：对象取文件名、计数排序', () => {
  expect(target({ file_path: '/a/b/register.tsx' })).toBe('register.tsx')
  expect(target({ command: 'git status\n  --short' })).toBe('git status --short')
  expect(target({ pattern: 'isBusy', path: '/x' })).toBe('isBusy')
  expect(target({ command: 'x'.repeat(50) })).toBe('x'.repeat(39) + '…')
  expect(target({})).toBe('')
  let a: Activity = { running: [{ id: '1', tool: 'Read', target: 'a' }, { id: '2', tool: 'Edit', target: 'b' }], done: [] }
  a = countDone(a, '1', 'Read')
  a = countDone(a, '2', 'Edit')
  a = countDone(a, '3', 'Edit')
  expect(a).toEqual({ running: [], done: [{ tool: 'Edit', count: 2 }, { tool: 'Read', count: 1 }] })
})

test('任务清单：TaskCreate / TaskUpdate / TodoWrite', () => {
  let t = applyTask([], { tool: 'TaskCreate', subject: '写测试', activeForm: '写测试中' }, { task: { id: '1', subject: '写测试' } })
  t = applyTask(t, { tool: 'TaskCreate', subject: '实现' }, { task: { id: '2', subject: '实现' } })
  t = applyTask(t, { tool: 'TaskUpdate', taskId: '1', status: 'in_progress' }, {})
  expect(t).toEqual([
    { id: '1', subject: '写测试', status: 'in_progress', active: '写测试中' },
    { id: '2', subject: '实现', status: 'pending', active: undefined },
  ])
  expect(applyTask(t, { tool: 'TaskUpdate', taskId: '2', status: 'deleted' }, {}).map(x => x.id)).toEqual(['1'])
  expect(applyTask(t, { tool: 'TaskCreate', subject: 'x' }, undefined)).toBe(t)
  expect(applyTask(t, { tool: 'TodoWrite', todos: [{ content: 'a', status: 'completed', activeForm: 'A' }] }, {}))
    .toEqual([{ id: 'todo:0', subject: 'a', status: 'completed', active: 'A' }])
})

test('子代理：进行中逐个列、结束的计数、记第一次看到的时间', () => {
  const seen = new Map([['a', 100]])
  const list = [
    { id: 'a', description: '找代码', type: 'Explore', status: 'running' },
    { id: 'b', description: '审查', type: 'review', status: 'completed' },
    { id: 'c', description: '闲着', type: 'x', status: 'idle' },
  ]
  expect(agentRows(list, seen, 500)).toEqual({
    active: [{ id: 'a', description: '找代码', type: 'Explore', status: 'running', since: 100 }],
    done: 1,
  })
  expect(seen.get('b')).toBe(500)
})

test('每小时花费', () => {
  expect(costRate(10, 2 * 3600e3)).toBe(5)
  expect(costRate(10, 5 * 60e3)).toBeUndefined()
})

test('Activity 工具名：MCP 去掉服务前缀、过长截断，次数不被挤到下一行', () => {
  expect(toolLabel('Bash')).toBe('Bash')
  expect(toolLabel('mcp__serena__find_symbol')).toBe('find_symbol')
  expect(toolLabel('mcp__openmotion__openmotion_open_preview')).toBe('openmotion_open_p…')
  expect(toolLabel('mcp__openmotion__openmotion_open_preview').length).toBe(18)
})

const BAND = {
  plugin: 'cc-side', component: 'PromptHint', surface: 'terminal',
  props: { isDraft: false, isWorking: false, hint: '? for shortcuts' },
} as const

for (const [mode, bandShown] of [['all', true], ['status', true], ['side', false]] as const) {
  test(`mode=${mode}：状态条${bandShown ? '显示' : '不显示'}`, { options: { mode } }, async ($, on) => {
    const st = { model: 'claude-opus-5-5', ctxWindow: 200000, ctxPercent: 40, ctxTokens: 80000, limits: [], startedAt: 0 }
    on('state.get', (_, e) => ({ value: { value: e.key === 'status' ? { shape: 'status-2', value: st } : undefined, version: 1 } }))
    on('ui.render', ($, e) => { const { Text } = $.ui.resolve(e); return <Text>? for shortcuts</Text> })
    const ui = await $.ui.mount(BAND)
    expect((await ui.find({ type: 'Text', text: /Opus 5\.5/ })) !== undefined).toBe(bandShown)
    expect((await ui.find({ type: 'Text', text: /for shortcuts/ })) !== undefined).toBe(true)
    await ui.unmount()
  })
}

test('窄屏：侧边栏被放到输入框上方（inline）时隐藏并关掉，不画内容', async ($, on) => {
  on('session.cwd', () => ({ value: '/w' }))
  const closed: string[] = []
  on('ui.close', (_, e) => { closed.push(e.id); return { value: undefined } })
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'inline' } })
  expect(await ui.find({ type: 'Text', text: /^Git$/ })).toBeUndefined()
  expect(closed).toEqual(['cc-side'])
  await ui.unmount()
})

for (const [mode, shown] of [['all', false], ['side', true]] as const) {
  test(`mode=${mode}：侧边栏${shown ? '显示' : '不显示'} Status、始终显示 Folder（有状态条时不重复）`, { options: { mode } }, async ($, on) => {
    on('session.cwd', () => ({ value: '/w' }))
    on('state.get', (_, e) => ({ value: { value: e.key === 'where' ? { shape: 'where-1', value: { root: '/w', cwd: '/w' } } : undefined, version: 1 } }))
    const ui = await $.ui.mount(PANE)
    expect((await ui.find({ type: 'Text', text: /^Status$/ })) !== undefined).toBe(shown)
    expect(await ui.find({ type: 'Text', text: /^Folder$/ })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^Git$/ })) !== undefined).toBe(true)
    await ui.unmount()
  })
}

test('子代理行带上它正在调用的工具（MCP 名去前缀），没在调用的不带', () => {
  const list = [
    { id: 'a', description: '找代码', type: 'Explore', status: 'running' },
    { id: 'b', description: '审查', type: 'review', status: 'running' },
  ]
  const current = new Map([['a', { id: 't1', tool: 'mcp__serena__find_symbol', target: 'Foo' }]])
  const rows = agentRows(list, new Map(), 100, current).active
  expect(rows[0]).toEqual({ id: 'a', description: '找代码', type: 'Explore', status: 'running', since: 100, tool: 'find_symbol', target: 'Foo' })
  expect(rows[1]?.tool).toBeUndefined()
})

test('子代理行带上模型名（Opus 5.5 / Sonnet 4.8），没有模型的不带', () => {
  const list = [
    { id: 'a', description: '找代码', type: 'Explore', status: 'running', model: 'claude-sonnet-4-8' },
    { id: 'b', description: '审查', type: 'review', status: 'running', model: 'claude-opus-5-5[1m]' },
    { id: 'c', description: '队友', type: 'teammate', status: 'running' },
  ]
  const rows = agentRows(list, new Map(), 100).active
  expect(rows.map(r => r.model)).toEqual(['Sonnet 4.8', 'Opus 5.5', undefined])
})
