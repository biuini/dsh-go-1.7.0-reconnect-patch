import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRea } from '../plugins/local-skill-manager/lib/rea.mjs'

function fixture(t, fail = false) {
  const home = mkdtempSync(join(tmpdir(), 'rea-test-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const counts = { start: 0, stop: 0 }
  const ctx = { plugin(_client, config) {
    assert.equal(config.serverName, 'rea')
    assert.deepEqual(config.args, [process.execPath, 'mcp'])
    counts.start++
    return {
      async await() { if (fail) throw Error('unavailable') },
      async dispose() { counts.stop++ },
    }
  } }
  const load = () => createRea(ctx, { home, cli: process.execPath, client: async () => ({}) })
  return { home, load, counts }
}

test('fresh install stays off; activation is idempotent and preference survives reload', async t => {
  const { load, counts } = fixture(t)
  const panel = load()
  assert.match(panel.snapshot().reaStatus, /已关闭/)
  assert.equal(counts.start, 0)
  await Promise.all([panel.action(true).result(), panel.action(true).result()])
  await panel.action(true).result()
  assert.equal(counts.start, 1)
  const restored = load()
  await new Promise(resolve => setImmediate(resolve))
  assert.match(restored.snapshot().reaStatus, /已启用/)
  await restored.action(false).result()
  assert.equal(counts.stop, 1)
  assert.match(load().snapshot().reaStatus, /已关闭/)
  assert.equal(counts.start, 2)
})

test('failed startup is disposed without recording opt-in', async t => {
  const { load, counts } = fixture(t, true)
  const result = await load().action(true).result()
  assert.match(result.toast, /启动失败/)
  assert.deepEqual(counts, { start: 1, stop: 1 })
  assert.match(load().snapshot().reaStatus, /已关闭/)
})

test('standalone installation is not touched', async t => {
  const { home, load, counts } = fixture(t)
  const dir = join(home, 'profiles', 'web')
  mkdirSync(dir, {recursive: true})
  writeFileSync(join(dir, 'package.json'), JSON.stringify({dsh: {profile: {bundles: ['local-rea-mcp']}}}))
  assert.match((await load().action(true).result()).toast, /独立版/)
  assert.equal(counts.start, 0)
})
