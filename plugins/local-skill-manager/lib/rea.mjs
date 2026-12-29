import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// Only manage the instance we own. Never edit the user's profile or other MCP servers.
export function createRea(ctx, {
  home = process.env.DSH_HOME || join(homedir(), '.dsh'),
  cli = '/opt/dsh-go/rea/scripts/rea.mjs',
  client = () => import('/opt/dsh/node_modules/@deepseek-ai/dsh-mcp-client/lib/index.js'),
} = {}) {
  const dir = join(home, 'dsh-go', 'local-skill-manager')
  const flag = join(dir, 'rea-enabled')
  const listeners = new Set()
  let fiber, busy, closed = false
  let state = '已关闭'
  const snapshot = () => ({ reaStatus: `内置 REA · ${state}（本机引擎全局）` })
  function show(text) {
    state = text
    for (const emit of listeners) {
      try { emit() } catch { listeners.delete(emit) }
    }
  }
  function external() {
    const profile = join(home, 'profiles', 'web', 'package.json')
    if (!existsSync(profile)) return false
    return JSON.parse(readFileSync(profile, 'utf8')).dsh?.profile?.bundles?.includes('local-rea-mcp')
  }
  async function stop() {
    if (fiber) await fiber.dispose()
    fiber = undefined
  }
  async function change(on, signal) {
    if (!on) {
      rmSync(flag, { force: true })
      await stop()
      show('已关闭')
      return
    }
    if (fiber) return
    if (external()) return show('请先停用独立版 local-rea-mcp')
    if (!existsSync(cli)) return show('运行时缺少 REA')
    show('正在启动')
    const mcp = await client()
    if (closed || signal?.aborted) return show('已取消')
    fiber = ctx.plugin(mcp, {
      serverName: 'rea', transport: 'stdio', command: process.execPath,
      args: [cli, 'mcp'], startupTimeoutMs: 35000, toolCallTimeoutMs: 450000,
      failOnStartupError: true,
    })
    await fiber.await()
    if (closed || signal?.aborted) {
      await stop()
      return show('已取消')
    }
    mkdirSync(dir, { recursive: true })
    writeFileSync(flag, '1\n', { mode: 0o600 })
    show('已启用')
  }
  function run(on, signal) {
    if (closed || busy) return Promise.resolve({ toast: '请稍后再试' })
    busy = change(on, signal).catch(async () => {
      if (on) {
        try { await stop() } catch { return show('清理失败，请重启引擎') }
      }
      show(on ? '启动失败，检查引擎日志或同名 MCP' : '关闭失败，请检查引擎日志')
    }).finally(() => { busy = undefined })
    return busy.then(() => ({ patch: snapshot(), toast: `内置 REA：${state}` }))
  }
  ctx.effect?.(() => () => {
    closed = true
    listeners.clear()
    // Cordis disposes the child fiber with this scope. Keep the saved preference.
  })
  try {
    if (existsSync(flag) && readFileSync(flag, 'utf8').trim() === '1') void run(true)
  } catch { show('偏好读取失败，未启动') }
  return {
    snapshot,
    subscribe(emit) { emit(); listeners.add(emit); return () => listeners.delete(emit) },
    action(on) {
      return {
        pending: { label: on ? '正在开启 REA' : '正在关闭 REA', timeoutMs: 55000 },
        result: signal => run(on, signal),
      }
    },
  }
}
