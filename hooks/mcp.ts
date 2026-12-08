import type { Mcp } from '../types'

// `claude mcp list` 每行形如 "claude.ai Gmail: https://... - ✔ Connected"；名字里可能有冒号（plugin:a:b），以第一个 ": " 为界
export function parseMcpList(stdout: string): { name: string; health: string }[] {
  return stdout
    .split('\n')
    .map(line => {
      const cut = line.indexOf(': ')
      const dash = line.lastIndexOf(' - ')
      if (cut <= 0 || dash < cut) return undefined
      const health = line.slice(dash + 3).trim()
      return { name: line.slice(0, cut), health: health.includes('✔') ? '' : health.replace(/^[^A-Za-z]+/, '') }
    })
    .filter((x): x is { name: string; health: string } => x !== undefined)
}

// 工具名里服务器名的写法：非 [A-Za-z0-9_-] 换成 _（claude.ai Gmail → claude_ai_Gmail）
export const toolKey = (name: string) => name.replace(/[^A-Za-z0-9_-]/g, '_')

// 面板上的短名：去掉 claude.ai 与 plugin:<插件>: 前缀
export const shortName = (name: string) => name.replace(/^claude\.ai /, '').replace(/^plugin:[^:]+:/, '')

// 只有登录工具（authenticate / complete_authentication）的服务器还没登录：/mcp 显示 needs authentication
const AUTH_TOOLS = new Set(['authenticate', 'complete_authentication'])

/**
 * 合并「配置了哪些」（claude mcp list）与「本会话加载了哪些」（工具名 mcp__<服务器>__<工具>），口径同 /mcp：
 * 有非登录工具 = 已连接（计工具数），只有登录工具 = 需要登录，配置了却没有工具 = 没连上；
 * 会话里有、配置里没有的（内置的 claude-in-chrome 等）追加在后面。
 */
export function mergeMcp(configured: { name: string; health: string }[], toolNames: string[]): Mcp[] {
  const live = new Map<string, string[]>()
  for (const n of toolNames) {
    const [, server, tool] = n.split('__')
    if (!server || !tool) continue
    live.set(server, [...(live.get(server) ?? []), tool])
  }
  const stateOf = (name: string, key: string, health: string): Mcp => {
    const tools = live.get(key)
    if (!tools) return { name, state: 'failed', tools: 0, health }
    const real = tools.filter(t => !AUTH_TOOLS.has(t)).length
    return real > 0 ? { name, state: 'connected', tools: real, health: '' } : { name, state: 'auth', tools: 0, health: '' }
  }
  const out = configured.map(c => stateOf(c.name, toolKey(c.name), c.health || 'not connected in this session'))
  const known = new Set(configured.map(c => toolKey(c.name)))
  for (const key of live.keys()) if (!known.has(key)) out.push(stateOf(key, key, ''))
  return out
}
