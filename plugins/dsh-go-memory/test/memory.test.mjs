import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  createMemoryStore,
  defaultState,
  embed,
  cosine,
  extractHeuristic,
  formatContext,
  normalizeSettings,
  parseTags,
  searchMemory,
  tokenize,
} from '../lib/store.js'

async function tempFile(t, name = 'memory.v1.json') {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return join(dir, name)
}

test('parseTags splits commas, dedupes, trims and caps', () => {
  assert.deepEqual(parseTags(' 咖啡，代码, #咖啡 , 测试 '), ['咖啡', '代码', '测试'])
  assert.deepEqual(parseTags(['a', 'b', 'a']), ['a', 'b'])
  assert.equal(parseTags(Array.from({ length: 30 }, (_, i) => `t${i}`)).length, 12)
  assert.equal(parseTags('x'.repeat(60))[0].length, 24)
})

test('tokenize emits Latin words and CJK bigrams', () => {
  const toks = tokenize('DeepSeek v4.1 喜欢喝咖啡')
  assert.ok(toks.includes('deepseek'))
  assert.ok(toks.includes('v4'))
  assert.ok(toks.includes('喜欢'))
  assert.ok(toks.includes('咖啡'))
})

test('embedding is deterministic, dim-bounded and cosine is 0..1', () => {
  const a = embed('喜欢喝咖啡 偏好美式', 64)
  const b = embed('喜欢喝咖啡 偏好美式', 64)
  assert.equal(a.length, 64)
  assert.deepEqual(a, b)
  const c = embed('完全无关的天气预报内容', 64)
  assert.ok(cosine(a, b) > 0.99)
  assert.ok(cosine(a, c) < cosine(a, b))
})

test('defaultState has sane defaults', () => {
  const st = defaultState()
  assert.equal(st.v, 1)
  assert.equal(st.settings.inject, true)
  assert.equal(st.settings.vectorDim, 64)
  assert.deepEqual(st.nodes, [])
  assert.deepEqual(st.edges, [])
  const s = normalizeSettings({ topK: 999, minScore: 5, vectorDim: 1, weights: { title: 99 } })
  assert.equal(s.topK, 20)
  assert.equal(s.minScore, 1)
  assert.equal(s.vectorDim, 8)
  assert.equal(s.weights.title, 5)
})

test('node CRUD, edges and cascade delete persist across reload', async (t) => {
  const file = await tempFile(t)
  const store = createMemoryStore(file)
  const a = store.addNode({ title: '咖啡偏好', body: '用户喜欢喝冰美式，不加糖', tags: '偏好, 饮料', source: 'manual' })
  const b = store.addNode({ title: '工作项目', body: 'DSH Go 修补项目使用 Flutter', tags: ['项目'] })
  assert.ok(a.id && b.id)
  const { edge } = store.addEdge({ from: a.id, to: b.id, relation: '关联', weight: 2 })
  assert.ok(edge.id)
  assert.ok(store.addEdge({ from: a.id, to: a.id }).error)
  assert.ok(store.addEdge({ from: a.id, to: 'missing' }).error)

  const updated = store.updateNode(a.id, { title: '咖啡偏好（已改）', body: '只喝冰美式', tags: '#偏好' })
  assert.equal(updated.title, '咖啡偏好（已改）')
  assert.deepEqual(updated.tags, ['偏好'])

  const store2 = createMemoryStore(file)
  assert.equal(store2.get().nodes.length, 2)
  assert.equal(store2.get().edges.length, 1)
  assert.equal(store2.get().nodes.find((n) => n.id === a.id).body, '只喝冰美式')

  assert.equal(store2.deleteNode(a.id), true)
  assert.equal(store2.get().edges.length, 0, 'edges touching a deleted node are removed')
  assert.equal(store2.deleteNode('nope'), false)
})

test('search filters by title/body/tag and multi-select tags (any/all)', async (t) => {
  const file = await tempFile(t)
  const store = createMemoryStore(file)
  const n1 = store.addNode({ title: '咖啡偏好', body: '喜欢冰美式', tags: ['饮料', '偏好'] })
  store.addNode({ title: '代码规范', body: '提交前跑测试', tags: ['代码', '偏好'] })
  store.addNode({ title: '旅行计划', body: '下个月去成都', tags: ['旅行'] })

  assert.equal(store.search({ title: '咖啡' }).rows.length, 1)
  assert.equal(store.search({ body: '测试' }).rows.length, 1)
  assert.equal(store.search({ tag: '旅行' }).rows.length, 1)
  // ANY selected tag
  assert.equal(store.search({ tags: ['饮料', '代码'] }).rows.length, 2)
  // ALL selected tags
  assert.equal(store.search({ tags: ['饮料', '代码'], matchAll: true }).rows.length, 0)
  assert.equal(store.search({ tags: ['饮料', '偏好'], matchAll: true }).rows.length, 1)
  assert.equal(store.search({ tags: ['饮料', '偏好'], matchAll: true }).rows[0].node.id, n1.id)
})

test('query scoring ranks matching nodes first and returns breakdown', async (t) => {
  const file = await tempFile(t)
  const store = createMemoryStore(file)
  store.addNode({ title: '咖啡偏好', body: '用户喜欢喝冰美式，不加糖', tags: ['偏好', '饮料'] })
  store.addNode({ title: '天气', body: '今天晴转多云', tags: ['天气'] })
  const res = store.search({ query: '我喜欢喝什么咖啡？' })
  assert.equal(res.rows[0].node.title, '咖啡偏好')
  assert.ok(res.rows[0].score > res.rows[1].score)
  const b = res.rows[0].breakdown
  for (const key of ['title', 'body', 'tags', 'vector', 'graph', 'recency']) {
    assert.equal(typeof b[key], 'number')
    assert.ok(b[key] >= 0 && b[key] <= 1)
  }
  assert.ok(b.title > 0)
})

test('graph weight lifts a linked neighbor above an unlinked near-tie', () => {
  const now = new Date().toISOString()
  const mk = (id, title, body) => ({ id, title, body, tags: [], source: 'manual', createdAt: now, updatedAt: now })
  const state = {
    v: 1,
    settings: normalizeSettings({ weights: { graph: 2, title: 0.1, body: 0.1, tags: 0, vector: 0, recency: 0 } }),
    nodes: [
      mk('a', 'coffee preference', 'likes iced americano'),
      mk('b', 'coffee note', 'about coffee beans'),
      mk('c', 'weather', 'sunny day'),
    ],
    edges: [],
  }
  const before = searchMemory(state, { query: 'coffee preference americano' })
  const state2 = { ...state, edges: [{ id: 'e1', from: 'a', to: 'b', relation: 'related', weight: 3, createdAt: now }] }
  const after = searchMemory(state2, { query: 'coffee preference americano' })
  const beforeB = before.rows.find((r) => r.node.id === 'b')
  const afterB = after.rows.find((r) => r.node.id === 'b')
  assert.ok(afterB.breakdown.graph > beforeB.breakdown.graph)
  assert.ok(afterB.score > beforeB.score)
})

test('vectorDim and weight changes affect scoring deterministically', () => {
  const now = new Date().toISOString()
  const node = { id: 'a', title: '咖啡 偏好', body: '用户喜欢冰美式', tags: ['偏好'], source: 'manual', createdAt: now, updatedAt: now }
  const mkState = (settings) => ({ v: 1, settings: normalizeSettings(settings), nodes: [node], edges: [] })
  const s1 = searchMemory(mkState({ vectorDim: 16 }), { query: '冰美式 咖啡' }).rows[0]
  const s2 = searchMemory(mkState({ vectorDim: 128 }), { query: '冰美式 咖啡' }).rows[0]
  assert.ok(s1.score > 0 && s2.score > 0)
  assert.equal(s1.breakdown.title, s2.breakdown.title, 'title signal is independent of vector dim')
  assert.equal(embed('冰美式 咖啡', 16).length, 16)
  assert.equal(embed('冰美式 咖啡', 128).length, 128)
  const titleOnly = searchMemory(mkState({ weights: { title: 5, body: 0, tags: 0, vector: 0, graph: 0, recency: 0 } }), { query: '咖啡' }).rows[0]
  assert.ok(titleOnly.breakdown.title > 0)
  assert.equal(titleOnly.score, 1)
})

test('contextFor injects relevant memories, respects switch, threshold, topK and escaping', async (t) => {
  const file = await tempFile(t)
  const store = createMemoryStore(file)
  store.addNode({ title: '咖啡偏好', body: '用户喜欢 <冰美式>，不加糖', tags: ['偏好'] })
  store.addNode({ title: '旅行', body: '下个月去成都', tags: ['旅行'] })
  const ctx = store.contextFor('帮我点一杯咖啡')
  assert.ok(ctx.startsWith('<long_term_memory>'))
  assert.ok(ctx.includes('咖啡偏好'))
  assert.ok(ctx.includes('&lt;冰美式&gt;'))
  assert.equal(store.contextFor(''), '')
  store.updateSettings({ inject: false })
  assert.equal(store.contextFor('咖啡'), '')
  store.updateSettings({ inject: true, minScore: 0.999 })
  assert.equal(store.contextFor('无关查询内容'), '')
  store.updateSettings({ minScore: 0.05, topK: 1, maxInjectChars: 200 })
  const small = store.contextFor('咖啡 旅行')
  assert.ok(small.length <= 200)
})

test('formatContext truncates to max chars and returns empty without rows', () => {
  const rows = [{ node: { title: 'T', body: 'B'.repeat(500), tags: [] }, score: 0.5 }]
  const out = formatContext(rows, normalizeSettings({ maxInjectChars: 220 }))
  assert.ok(out.length <= 220)
  assert.equal(formatContext([], normalizeSettings(null)), '')
})

test('extractHeuristic picks preference-like sentences only', () => {
  const got = extractHeuristic('今天天气不错。以后回复请用中文，记住我喜欢简洁。明天要去买东西。')
  assert.ok(got.length >= 1)
  assert.ok(got.some((g) => g.body.includes('记住我喜欢简洁')))
  assert.ok(!got.some((g) => g.body.includes('今天天气不错')))
})

test('auto dedupe skips identical title or body', async (t) => {
  const file = await tempFile(t)
  const store = createMemoryStore(file)
  const a = store.addNode({ title: '用户偏好', body: '喜欢深色主题', tags: ['偏好'], source: 'auto' }, { dedupe: true })
  const b = store.addNode({ title: '用户偏好', body: '不同内容', tags: ['偏好'], source: 'auto' }, { dedupe: true })
  assert.equal(a.id, b.id)
  assert.equal(store.get().nodes.length, 1)
})

test('corrupt file falls back to empty state and save recovers it', async (t) => {
  const file = await tempFile(t)
  await writeFile(file, '{broken json', 'utf8')
  const store = createMemoryStore(file)
  assert.deepEqual(store.get().nodes, [])
  store.addNode({ title: '恢复', body: '写入后文件可再次解析' })
  const parsed = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(parsed.nodes.length, 1)
})
