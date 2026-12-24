// 长期记忆 + 网状记忆库（dsh-go 原生插件）：
//   - 手动新建/编辑节点（标题、正文、标签），自动提炼（turn/end 用当前模型蒸馏）+ 手动从当前对话提炼；
//   - 节点筛选：标题 / 正文 / 标签关键字，多选标签（任一 / 全部）；
//   - 连边（from → to、关系、权重），检索融合 标题 / 正文 / 标签 / 向量（哈希 n-gram，维度可调）/ 连边扩散 / 新近度；
//   - 搜索调试：展示每条结果的分项得分与是否会注入；
//   - 请求时通过 systemPrompt.context 注入相关记忆（可开关、条数、最低分、字符上限）。
import fs from 'node:fs'
import { join } from 'node:path'
import {
  createMemoryStore,
  defaultMemoryFile,
  defaultMemoryRoot,
  normalizeSettings,
  parseTags,
  extractHeuristic,
  searchMemory,
} from './store.js'

export const name = 'dsh-go-memory'

const NODE_PAGE_SIZE = 5
const EDGE_PAGE_SIZE = 8
const MAX_TAG_OPTIONS = 24
const MAX_LINK_NODES = 30
const DATA_BUDGET = 30000
const PATCH_BUDGET = 15000
const PATCH_MAX = 4

const esc = (v) => String(v ?? '')
const dateShort = (iso) => {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ''
  const d = new Date(t)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)) }
function intOr(v, fallback, lo, hi) {
  const n = Number(v)
  if (!Number.isFinite(n)) return fallback
  return clamp(Math.round(n), lo, hi)
}
function numOr(v, fallback, lo, hi) {
  const n = Number(v)
  if (!Number.isFinite(n)) return fallback
  return clamp(n, lo, hi)
}

function settingsFormFrom(settings) {
  return {
    inject: settings.inject,
    autoExtract: settings.autoExtract,
    topK: settings.topK,
    minScore: settings.minScore,
    maxInjectChars: settings.maxInjectChars,
    vectorDim: settings.vectorDim,
    wTitle: settings.weights.title,
    wBody: settings.weights.body,
    wTags: settings.weights.tags,
    wVector: settings.weights.vector,
    wGraph: settings.weights.graph,
    wRecency: settings.weights.recency,
  }
}

function settingsPatchFrom(form) {
  return {
    inject: form.inject === true,
    autoExtract: form.autoExtract === true,
    topK: intOr(form.topK, 5, 1, 20),
    minScore: numOr(form.minScore, 0.12, 0, 1),
    maxInjectChars: intOr(form.maxInjectChars, 1500, 200, 8000),
    vectorDim: intOr(form.vectorDim, 64, 8, 512),
    weights: {
      title: numOr(form.wTitle, 1, 0, 5),
      body: numOr(form.wBody, 0.6, 0, 5),
      tags: numOr(form.wTags, 0.8, 0, 5),
      vector: numOr(form.wVector, 1, 0,5),
      graph: numOr(form.wGraph, 0.35, 0, 5),
      recency: numOr(form.wRecency, 0.05, 0, 5),
    },
  }
}

function messageText(message, max = 4000) {
  if (!message || typeof message !== 'object') return ''
  let out = ''
  if (typeof message.text === 'string') out = message.text
  else if (Array.isArray(message.content)) {
    for (const part of message.content) {
      if (part?.type === 'text' && typeof part.text === 'string') out += part.text
    }
  }
  out = out.trim()
  return out.length > max ? out.slice(0, max) : out
}

function eventUserText(event) {
  // user/message event data is the message itself; only real human messages count.
  const data = event?.data
  if (!data || typeof data !== 'object') return ''
  const kind = data.source?.kind
  if (kind && kind !== 'user') return ''
  const text = messageText(data)
  return text
}

function latestUserQuery(session) {
  if (!session) return ''
  try {
    const events = typeof session.readEvents === 'function' ? session.readEvents() : []
    for (let i = events.length - 1; i >= 0; i--) {
      const ev = events[i]
      if (ev?.type !== 'user/message') continue
      const text = eventUserText(ev)
      if (text) return text
    }
  } catch {}
  return ''
}

function sessionTranscript(session, limit = 24) {
  if (!session) return ''
  try {
    const events = typeof session.readEvents === 'function' ? session.readEvents() : []
    const lines = []
    for (let i = events.length - 1; i >= 0 && lines.length < limit; i--) {
      const ev = events[i]
      if (ev?.type === 'user/message') {
        const text = eventUserText(ev)
        if (text && !text.startsWith('<system-reminder>')) lines.push(`用户：${text}`)
      } else if (ev?.type === 'assistant/message') {
        const text = messageText(ev.data?.message ?? ev.data, 1500)
        if (text) lines.push(`助手：${text}`)
      }
    }
    return lines.reverse().join('\n')
  } catch { return '' }
}

function parseExtracted(text) {
  let s = String(text ?? '').trim()
  if (!s) return []
  s = s.replace(/^```[a-zA-Z0-9_-]*\s*\n?/, '').replace(/```\s*$/, '').trim()
  const start = s.indexOf('[')
  const end = s.lastIndexOf(']')
  if (start < 0 || end <= start) return []
  let arr
  try { arr = JSON.parse(s.slice(start, end + 1)) } catch { return [] }
  if (!Array.isArray(arr)) return []
  const out = []
  for (const item of arr.slice(0, 5)) {
    if (!item || typeof item !== 'object') continue
    const title = String(item.title ?? '').trim().slice(0, 200)
    const body = String(item.body ?? '').trim().slice(0, 4000)
    if (!title && !body) continue
    const tags = parseTags(item.tags ?? [])
    out.push({ title: title || body.slice(0, 24), body, tags: tags.length ? tags : ['自动提炼'] })
  }
  return out
}

const EXTRACT_PROMPT = `你是长期记忆提炼器。请从下面的对话中提炼值得长期记住的信息：
- 用户身份、偏好、习惯、长期目标、技术栈、称呼；
- 项目约定、重要决定、可复用的结论；
- 忽略寒暄、一次性任务细节、临时状态和敏感凭据。
只输出 JSON 数组，不要代码围栏和额外解释。每项格式：
{"title":"简短标题","body":"一到三句具体内容","tags":["标签1","标签2"]}
最多 3 项；没有值得长期记住的信息就输出 []。

对话：
`

export function apply(ctx) {
  const store = createMemoryStore(defaultMemoryFile())
  let filters = { title: '', body: '', tag: '', tags: [], matchAll: false }
  let newNode = { title: '', body: '', tags: '' }
  let editingId = null
  let editDraft = { title: '', body: '', tags: '' }
  let pendingDeleteId = null
  let page = 0
  let edgePage = 0
  let linkMode = ''
  let linkFrom = ''
  let linkTo = ''
  let edgeDraft = { relation: '关联', weight: 1 }
  let pendingEdgeDelete = null
  let debugQuery = ''
  let debugResult = null
  let settingsForm = settingsFormFrom(store.get().settings)
  let lastLocale = ''
  const emitters = new Map()

  const LLM = () => { try { return ctx.get('llm') } catch { return undefined } }
  const sessionsService = () => { try { return ctx.get('sessions') } catch { return undefined } }

  function currentCatalog() {
    try {
      const mc = ctx.get('modelController')
      if (mc && typeof mc.catalog === 'function') return { svc: mc, method: 'catalog' }
      const sc = ctx.get('sessionController')
      if (sc && typeof sc.modelCatalog === 'function') return { svc: sc, method: 'modelCatalog' }
    } catch {}
    return null
  }

  async function defaultSelection(signal) {
    const cat = currentCatalog()
    if (!cat) return null
    try {
      const catalog = await cat.svc[cat.method](signal)
      const d = catalog?.default
      if (d?.provider && d?.model) return { provider: d.provider, model: d.model, reasoningEffort: d.reasoningEffort }
    } catch {}
    return null
  }

  async function callModel(prompt, signal) {
    const llm = LLM()
    if (!llm?.prepareCall) throw new Error('引擎不支持模型调用')
    const sel = await defaultSelection(signal)
    if (!sel) throw new Error('没有可用模型')
    const prepared = await llm.prepareCall({ provider: sel.provider, model: sel.model }, signal)
    const messages = [{
      id: `memory-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      role: 'user',
      content: [{ type: 'text', text: prompt }],
      source: { kind: 'user' },
    }]
    let out = ''
    for await (const chunk of prepared.stream({ ...prepared.config, messages, signal })) {
      if (chunk?.type === 'finish') {
        if (chunk.reason?.kind === 'error') {
          const f = chunk.reason.failure ?? chunk.reason.error ?? {}
          throw new Error(String(f.message ?? f.code ?? '调用失败'))
        }
        if (chunk.reason?.kind === 'aborted') throw new Error('aborted')
      } else if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
        out += chunk.text
        if (out.length > 12000) break
      }
    }
    return out
  }

  function addExtracted(items, source, sessionId) {
    let added = 0
    const st = store.get()
    for (const item of items) {
      const title = String(item.title ?? '').trim()
      const body = String(item.body ?? '').trim()
      if (!title && !body) continue
      const exists = st.nodes.some((n) =>
        n.title.trim().toLowerCase() === (title || body.slice(0, 24)).trim().toLowerCase() ||
        (body && n.body.trim().toLowerCase() === body.toLowerCase()))
      if (exists) continue
      store.addNode({ title, body, tags: item.tags ?? ['自动提炼'], source, sessionId }, { dedupe: true })
      added++
    }
    return added
  }

  let extractChain = Promise.resolve()
  function enqueueExtract(fn) {
    const run = extractChain.then(fn, fn)
    extractChain = run.catch(() => {})
    return run
  }

  async function extractIntoStore(text, source, sessionId, signal) {
    const clean = String(text ?? '').trim()
    if (clean.length < 12) return { added: 0, reason: 'empty' }
    let items = []
    let usedModel = false
    try {
      const answer = await callModel(EXTRACT_PROMPT + clean.slice(0, 6000), signal)
      items = parseExtracted(answer)
      usedModel = items.length > 0 || /\[\s*\]/.test(String(answer ?? ''))
    } catch {}
    if (!usedModel) items = extractHeuristic(clean)
    const added = addExtracted(items, source, sessionId)
    return { added, skipped: items.length - added, usedModel }
  }

  function bumpAll() {
    if (emitters.size === 0) return
    let data
    try { data = buildData(lastLocale) } catch { return }
    for (const em of emitters.values()) { try { em(data) } catch {} }
  }

  function latestSettings() {
    return store.get().settings
  }

  function nodeLabel(node, zh) {
    if (!node) return zh ? '未选择' : 'not selected'
    return node.title || (zh ? '未命名' : 'Untitled')
  }

  function buildCard(node, st, zh, degreeMap) {
    const bodyPreview = node.body.length > 150 ? `${node.body.slice(0, 150)}…` : node.body
    const tagText = node.tags.length ? node.tags.map((t) => `#${t}`).join(' ') : (zh ? '无标签' : 'no tags')
    const meta = `${zh ? '标签' : 'Tags'}：${tagText} · ${node.source === 'auto' ? (zh ? '自动提炼' : 'auto') : (zh ? '手动' : 'manual')} · ${zh ? '连边' : 'links'} ${degreeMap.get(node.id) ?? 0} · ${dateShort(node.updatedAt)}`
    const children = [
      { type: 'text', text: node.title, style: { size: 'subtitle', weight: 'semibold' } },
      ...(bodyPreview ? [{ type: 'text', text: bodyPreview, style: { size: 'caption', maxLines: 3 } }] : []),
      { type: 'text', text: meta, style: { size: 'caption' } },
      {
        type: 'actions',
        items: [
          { label: zh ? '编辑' : 'Edit', action: { id: 'edit-node', args: { id: node.id } }, icon: 'edit' },
          { label: zh ? '删除' : 'Delete', action: { id: 'ask-delete', args: { id: node.id } }, icon: 'delete' },
        ],
      },
    ]
    if (pendingDeleteId === node.id) {
      children.push({
        type: 'actions',
        items: [
          { label: zh ? '确认删除节点及连边' : 'Confirm delete', action: { id: 'delete-node', args: { id: node.id } }, icon: 'delete' },
          { label: zh ? '取消' : 'Cancel', action: 'cancel-delete' },
        ],
      })
    }
    if (editingId === node.id) {
      children.push({
        type: 'form',
        submit: 'save-edit',
        submitLabel: zh ? '保存修改' : 'Save',
        children: [
          { type: 'textField', label: zh ? '标题' : 'Title', bind: 'data.edit.title', maxLength: 200, required: true },
          { type: 'textField', label: zh ? '正文' : 'Body', bind: 'data.edit.body', multiline: true, maxLines: 6, maxLength: 2000 },
          { type: 'textField', label: zh ? '标签（逗号分隔）' : 'Tags (comma separated)', bind: 'data.edit.tags', maxLength: 200 },
        ],
      })
      children.push({ type: 'actions', items: [{ label: zh ? '取消编辑' : 'Cancel edit', action: 'cancel-edit' }] })
    }
    return { type: 'stack', children }
  }

  function debugBlocks(result, settings, zh) {
    const blocks = []
    if (!result) return blocks
    const w = settings.weights
    const head = zh
      ? `向量维度 ${settings.vectorDim} · 权重：标题 ${w.title} / 正文 ${w.body} / 标签 ${w.tags} / 向量 ${w.vector} / 连边 ${w.graph} / 新近 ${w.recency} · 注入阈值 ${settings.minScore} · 最多 ${settings.topK} 条`
      : `vector dim ${settings.vectorDim} · weights: title ${w.title} / body ${w.body} / tags ${w.tags} / vector ${w.vector} / graph ${w.graph} / recency ${w.recency} · min score ${settings.minScore} · top ${settings.topK}`
    blocks.push({ type: 'text', text: head, style: { size: 'caption', maxLines: 4 } })
    if (!result.query) {
      blocks.push({ type: 'text', text: zh ? '输入查询后再点「运行检索」，这里会列出每条结果的分项得分。' : 'Enter a query and tap Run to see score breakdowns.', style: { size: 'caption' } })
      return blocks
    }
    const rows = result.rows.slice(0, 5)
    if (rows.length === 0) {
      blocks.push({ type: 'text', text: zh ? '没有匹配的节点。' : 'No matching nodes.', style: { size: 'caption' } })
      return blocks
    }
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]
      const b = r.breakdown
      const inject = r.score >= settings.minScore && i < settings.topK
      const line = `${i + 1}. ${r.node.title} — ${r.score.toFixed(3)}（标题 ${b.title.toFixed(2)} / 正文 ${b.body.toFixed(2)} / 标签 ${b.tags.toFixed(2)} / 向量 ${b.vector.toFixed(2)} / 连边 ${b.graph.toFixed(2)} / 新近 ${b.recency.toFixed(2)}）${inject ? (zh ? ' · 会注入' : ' · injected') : ''}`
      blocks.push({ type: 'text', text: line, style: { size: 'caption', maxLines: 4 } })
    }
    if (result.rows.length > rows.length) {
      blocks.push({ type: 'text', text: zh ? `…还有 ${result.rows.length - rows.length} 条结果未显示` : `…${result.rows.length - rows.length} more`, style: { size: 'caption' } })
    }
    return blocks
  }

  function buildData(locale) {
    const zh = !String(locale ?? '').startsWith('en')
    lastLocale = locale ?? ''
    const st = store.get()
    const settings = st.settings
    const tagList = store.tags()
    const tagValues = tagList.slice(0, MAX_TAG_OPTIONS).map((t) => t.tag)
    filters.tags = filters.tags.filter((t) => tagValues.includes(t))
    const res = store.search({
      title: filters.title, body: filters.body, tag: filters.tag,
      tags: filters.tags, matchAll: filters.matchAll,
    })
    const total = res.rows.length
    const pages = Math.max(1, Math.ceil(total / NODE_PAGE_SIZE))
    page = clamp(page, 0, pages - 1)
    const pageRows = res.rows.slice(page * NODE_PAGE_SIZE, (page + 1) * NODE_PAGE_SIZE)
    const degreeMap = new Map()
    for (const e of st.edges) {
      degreeMap.set(e.from, (degreeMap.get(e.from) ?? 0) + 1)
      degreeMap.set(e.to, (degreeMap.get(e.to) ?? 0) + 1)
    }
    if (editingId && !st.nodes.some((n) => n.id === editingId)) {
      editingId = null
    }
    const cards = pageRows.map(({ node }) => buildCard(node, st, zh, degreeMap))

    const nodeMap = new Map(st.nodes.map((n) => [n.id, n]))
    const edgeTotal = st.edges.length
    const edgePages = Math.max(1, Math.ceil(edgeTotal / EDGE_PAGE_SIZE))
    edgePage = clamp(edgePage, 0, edgePages - 1)
    const edgeSlice = st.edges.slice(edgePage * EDGE_PAGE_SIZE, (edgePage + 1) * EDGE_PAGE_SIZE)
    const edgesList = edgeSlice.map((e) => {
      const from = nodeLabel(nodeMap.get(e.from), zh)
      const to = nodeLabel(nodeMap.get(e.to), zh)
      return {
        title: `${from} → ${to} · ${e.relation} · ${zh ? '权重' : 'w'} ${e.weight}`,
        subtitle: pendingEdgeDelete === e.id ? (zh ? '再点一次确认删除' : 'tap again to confirm') : dateShort(e.createdAt),
        action: pendingEdgeDelete === e.id
          ? { id: 'delete-edge', args: { id: e.id } }
          : { id: 'ask-delete-edge', args: { id: e.id } },
        tone: pendingEdgeDelete === e.id ? 'bad' : undefined,
      }
    })
    const linkFromNode = nodeMap.get(linkFrom)
    const linkToNode = nodeMap.get(linkTo)
    let linkHint
    if (linkMode === 'from') linkHint = zh ? '请选择起点节点：' : 'Pick the source node:'
    else if (linkMode === 'to') linkHint = zh ? '请选择终点节点：' : 'Pick the target node:'
    else linkHint = zh
      ? `起点：${nodeLabel(linkFromNode, zh)} · 终点：${nodeLabel(linkToNode, zh)}`
      : `From: ${nodeLabel(linkFromNode, zh)} · To: ${nodeLabel(linkToNode, zh)}`
    const linkNodes = linkMode
      ? st.nodes.slice(0, MAX_LINK_NODES).map((n) => ({
        title: (n.id === linkFrom ? '✓ ' : n.id === linkTo ? '✓ ' : '') + n.title,
        subtitle: n.tags.length ? n.tags.map((t) => `#${t}`).join(' ') : undefined,
        action: { id: 'link-pick', args: { id: n.id } },
      }))
      : []

    const pagerActions = [
      { label: zh ? '上一页' : 'Prev', action: 'prev-page' },
      { label: zh ? '下一页' : 'Next', action: 'next-page' },
    ]
    const edgePagerActions = [
      { label: zh ? '上一页' : 'Prev', action: 'edge-prev-page' },
      { label: zh ? '下一页' : 'Next', action: 'edge-next-page' },
    ]
    const debugSettings = settings
    const debugBlocksOut = debugBlocks(debugResult, debugSettings, zh)
    const tagFilterList = tagList.slice(0, MAX_TAG_OPTIONS).map((t) => ({
      title: `${filters.tags.includes(t.tag) ? '☑ ' : '☐ '}#${t.tag} (${t.count})`,
      action: { id: 'toggle-filter-tag', args: { tag: t.tag } },
    }))
    const tagFilterTitle = filters.tags.length > 0
      ? (zh ? `标签过滤（已选 ${filters.tags.length} 个，点击切换）` : `Tag filter (${filters.tags.length} selected)`)
      : (zh ? `按标签过滤（多选，共 ${tagList.length} 个标签）` : `Filter by tags (multi, ${tagList.length})`)
    const data = {
      stats: zh
        ? `节点 ${st.nodes.length} · 连边 ${st.edges.length} · 向量维度 ${settings.vectorDim} · 注入${settings.inject ? '开' : '关'} · 自动提炼${settings.autoExtract ? '开' : '关'}`
        : `Nodes ${st.nodes.length} · edges ${st.edges.length} · vector ${settings.vectorDim} · inject ${settings.inject ? 'on' : 'off'} · auto ${settings.autoExtract ? 'on' : 'off'}`,
      filterTitleOptionsNote: zh ? '标题 / 正文 / 标签 筛选' : 'Filter by title / body / tag',
      filters: { title: filters.title, body: filters.body, tag: filters.tag, matchAll: filters.matchAll },
      tagFilterTitle,
      tagFilterList,
      newNode: { ...newNode },
      pageInfo: zh
        ? `第 ${page + 1}/${pages} 页 · 共 ${total} 个节点${total !== st.nodes.length ? `（已筛选，全部 ${st.nodes.length}）` : ''}`
        : `Page ${page + 1}/${pages} · ${total} node(s)${total !== st.nodes.length ? ` (filtered of ${st.nodes.length})` : ''}`,
      pagerActions,
      cards,
      edit: { ...editDraft },
      editVisible: editingId !== null,
      linkHint,
      linkNodes,
      linkPager: '',
      edgesList,
      edgePageInfo: zh ? `第 ${edgePage + 1}/${edgePages} 页 · 共 ${edgeTotal} 条连边` : `Page ${edgePage + 1}/${edgePages} · ${edgeTotal} edge(s)`,
      edgePagerActions,
      edgeForm: { ...edgeDraft },
      edgeConfirmVisible: pendingEdgeDelete !== null,
      debug: { query: debugQuery },
      debugSummary: debugResult
        ? (zh ? `查询「${debugResult.query}」：${debugResult.rows.length} 条结果（显示前 5 条）` : `Query "${debugResult.query}": ${debugResult.rows.length} result(s)`)
        : (zh ? '还没有运行检索。' : 'No search run yet.'),
      debugBlocks: debugBlocksOut,
      settingsForm: { ...settingsForm },
      settingsNote: zh
        ? '向量：字符 n-gram 哈希嵌入（维度可调 8–512）；连边扩散：相邻节点基础分的加权平均；新近度：30 天半衰。'
        : 'Vector: hashed n-gram embedding (dim 8–512); graph: weighted neighbor base-score diffusion; recency: 30-day half-life.',
      extractHint: zh ? '自动提炼在每轮结束时用默认模型蒸馏；也可点「从当前对话提炼」（需在对话面板中打开）。' : 'Auto extraction distills at turn end with the default model; or tap Extract from chat (open inside a chat panel).',
      footer: zh
        ? `存储：${store.file}`
        : `Stored: ${store.file}`,
    }
    // 兜底控制体积：极端情况下把卡片截断并附提示，避免整帧超 32KB 被桥拒收
    if (bytesOf(data) > DATA_BUDGET) {
      const keep = []
      let used = bytesOf({ ...data, cards: [] })
      for (const card of data.cards) {
        const cost = bytesOf(card)
        if (used + cost > DATA_BUDGET - 400) break
        used += cost
        keep.push(card)
      }
      data.cards = keep.length < cards.length
        ? [...keep, { type: 'text', text: zh ? '…本页卡片过大，已截断显示' : '…cards truncated', style: { size: 'caption' } }]
        : keep
    }
    return data
  }

  const reply = (toast, data) => {
    const out = []
    if (typeof toast === 'string' && toast.length > 0) out.push({ toast })
    if (data && typeof data === 'object') {
      if (bytesOf(data) <= PATCH_BUDGET) out.push({ patch: data })
      else {
        const chunks = splitPatch(data)
        for (const c of chunks.slice(0, Math.max(1, PATCH_MAX - out.length))) out.push({ patch: c })
      }
    }
    return out
  }

  const encoder = typeof TextEncoder === 'function' ? new TextEncoder() : null
  function bytesOf(v) {
    try {
      const s = typeof v === 'string' ? v : JSON.stringify(v)
      return encoder ? encoder.encode(s).length : s.length * 3
    } catch { return Infinity }
  }
  function splitPatch(data) {
    const out = []
    let cur = {}
    let size = 2
    for (const [k, v] of Object.entries(data)) {
      const cost = bytesOf(v) + bytesOf(k) + 4
      if (size + cost > PATCH_BUDGET && Object.keys(cur).length > 0) {
        out.push(cur); cur = {}; size = 2
      }
      cur[k] = v
      size += cost
    }
    if (Object.keys(cur).length > 0) out.push(cur)
    return out
  }

  function vals(event) {
    const v = event?.value
    if (v && typeof v === 'object' && v.values && typeof v.values === 'object') return v.values
    return {}
  }
  function argsOf(event) {
    const v = event?.value
    if (v && typeof v === 'object' && v.args && typeof v.args === 'object') return v.args
    return v && typeof v === 'object' ? v : {}
  }
  function strVal(v) { return typeof v === 'string' ? v : v == null ? '' : String(v) }

  ctx.inject(['dshGo'], (bridge) => {
    const dshGo = bridge.dshGo

    dshGo.panel('memory', {
      view: (scope, caps) => {
        const zh = !String(caps?.locale ?? '').startsWith('en')
        lastLocale = caps?.locale ?? lastLocale
        return {
          v: 2,
          type: 'stack',
          title: zh ? '长期记忆' : 'Long-term memory',
          children: [
            { type: 'text', text: { $: 'data.stats' }, style: { size: 'caption' } },
            {
              type: 'tabs',
              items: [
                {
                  label: zh ? '记忆' : 'Memory',
                  children: [
                    {
                      type: 'form',
                      submit: 'apply-filter',
                      submitLabel: zh ? '筛选' : 'Filter',
                      children: [
                        { type: 'textField', label: zh ? '标题筛选' : 'Title filter', bind: 'data.filters.title', maxLength: 200 },
                        { type: 'textField', label: zh ? '正文筛选' : 'Body filter', bind: 'data.filters.body', maxLength: 200 },
                        { type: 'textField', label: zh ? '标签筛选' : 'Tag filter', bind: 'data.filters.tag', maxLength: 200 },
                        { type: 'toggle', label: zh ? '同时含全部选中标签' : 'Match all selected tags', bind: 'data.filters.matchAll' },
                      ],
                    },
                    {
                      type: 'collapsible',
                      label: { $: 'data.tagFilterTitle' },
                      expanded: false,
                      children: [
                        { type: 'list', items: { $: 'data.tagFilterList' } },
                      ],
                    },
                    {
                      type: 'actions',
                      items: [
                        { label: zh ? '清除筛选' : 'Clear filter', action: 'clear-filter' },
                        { label: zh ? '从当前对话提炼' : 'Extract from chat', action: 'extract-session', icon: 'sparkle' },
                      ],
                    },
                    {
                      type: 'collapsible',
                      label: zh ? '新建记忆' : 'New memory',
                      expanded: false,
                      children: [
                        {
                          type: 'form',
                          submit: 'add-node',
                          submitLabel: zh ? '添加记忆' : 'Add memory',
                          children: [
                            { type: 'textField', label: zh ? '标题' : 'Title', bind: 'data.newNode.title', maxLength: 200 },
                            { type: 'textField', label: zh ? '正文' : 'Body', bind: 'data.newNode.body', multiline: true, maxLines: 5, maxLength: 2000 },
                            { type: 'textField', label: zh ? '标签（逗号分隔）' : 'Tags (comma separated)', bind: 'data.newNode.tags', maxLength: 200 },
                          ],
                        },
                      ],
                    },
                    { type: 'text', text: { $: 'data.pageInfo' }, style: { size: 'caption' } },
                    { type: 'actions', items: { $: 'data.pagerActions' } },
                    { type: 'stack', children: { $: 'data.cards' } },
                    { type: 'text', text: { $: 'data.extractHint' }, style: { size: 'caption' } },
                  ],
                },
                {
                  label: zh ? '连边' : 'Edges',
                  children: [
                    { type: 'text', text: { $: 'data.linkHint' }, style: { size: 'caption' } },
                    {
                      type: 'actions',
                      items: [
                        { label: zh ? '选择起点' : 'Pick from', action: 'link-from' },
                        { label: zh ? '选择终点' : 'Pick to', action: 'link-to' },
                        { label: zh ? '清除选择' : 'Clear', action: 'link-clear' },
                      ],
                    },
                    { type: 'list', items: { $: 'data.linkNodes' } },
                    {
                      type: 'form',
                      submit: 'add-edge',
                      submitLabel: zh ? '添加连边' : 'Add edge',
                      children: [
                        { type: 'textField', label: zh ? '关系' : 'Relation', bind: 'data.edgeForm.relation', maxLength: 32, placeholder: zh ? '关联 / 支持 / 反例…' : 'related / supports…' },
                        { type: 'number', label: zh ? '权重' : 'Weight', bind: 'data.edgeForm.weight', min: 0.1, max: 5 },
                      ],
                    },
                    { type: 'text', text: { $: 'data.edgePageInfo' }, style: { size: 'caption' } },
                    { type: 'actions', items: { $: 'data.edgePagerActions' } },
                    { type: 'list', items: { $: 'data.edgesList' } },
                  ],
                },
                {
                  label: zh ? '搜索调试' : 'Search debug',
                  children: [
                    {
                      type: 'form',
                      submit: 'run-debug',
                      submitLabel: zh ? '运行检索' : 'Run search',
                      children: [
                        { type: 'textField', label: zh ? '查询' : 'Query', bind: 'data.debug.query', maxLength: 500 },
                      ],
                    },
                    { type: 'text', text: { $: 'data.debugSummary' }, style: { size: 'caption' } },
                    { type: 'stack', children: { $: 'data.debugBlocks' } },
                  ],
                },
                {
                  label: zh ? '设置' : 'Settings',
                  children: [
                    {
                      type: 'form',
                      submit: 'save-settings',
                      submitLabel: zh ? '保存设置' : 'Save settings',
                      children: [
                        { type: 'toggle', label: zh ? '请求时自动注入相关记忆' : 'Inject relevant memory on requests', bind: 'data.settingsForm.inject' },
                        { type: 'toggle', label: zh ? '每轮结束自动提炼（默认模型）' : 'Auto extract at turn end (default model)', bind: 'data.settingsForm.autoExtract' },
                        { type: 'number', label: zh ? '注入条数上限' : 'Top K', bind: 'data.settingsForm.topK', min: 1, max: 20 },
                        { type: 'number', label: zh ? '注入最低分' : 'Min score', bind: 'data.settingsForm.minScore', min: 0, max: 1 },
                        { type: 'number', label: zh ? '注入最大字符数' : 'Max inject chars', bind: 'data.settingsForm.maxInjectChars', min: 200, max: 8000 },
                        { type: 'number', label: zh ? '向量维度' : 'Vector dim', bind: 'data.settingsForm.vectorDim', min: 8, max: 512 },
                        { type: 'number', label: zh ? '权重：标题' : 'Weight: title', bind: 'data.settingsForm.wTitle', min: 0, max: 5 },
                        { type: 'number', label: zh ? '权重：正文' : 'Weight: body', bind: 'data.settingsForm.wBody', min: 0, max: 5 },
                        { type: 'number', label: zh ? '权重：标签' : 'Weight: tags', bind: 'data.settingsForm.wTags', min: 0, max: 5 },
                        { type: 'number', label: zh ? '权重：向量' : 'Weight: vector', bind: 'data.settingsForm.wVector', min: 0, max: 5 },
                        { type: 'number', label: zh ? '权重：连边' : 'Weight: graph', bind: 'data.settingsForm.wGraph', min: 0, max: 5 },
                        { type: 'number', label: zh ? '权重：新近度' : 'Weight: recency', bind: 'data.settingsForm.wRecency', min: 0, max: 5 },
                      ],
                    },
                    { type: 'text', text: { $: 'data.settingsNote' }, style: { size: 'caption' } },
                  ],
                },
              ],
            },
            { type: 'text', text: { $: 'data.footer' }, style: { size: 'caption' } },
          ],
        }
      },
      data: (scope, emit, info) => {
        const key = JSON.stringify(scope ?? {})
        lastLocale = info?.locale ?? lastLocale
        emitters.set(key, emit)
        try { emit(buildData(lastLocale)) } catch {}
        // 自动提炼完成后由 bumpAll() 主动推帧；不做定时全量推送，避免打断正在输入的表单草稿。
        return () => {
          emitters.delete(key)
        }
      },
      actions: {
        'prev-page': (_s, event) => { page = Math.max(0, page - 1); return reply('', buildData(event?.locale)) },
        'next-page': (_s, event) => { page += 1; return reply('', buildData(event?.locale)) },
        'edge-prev-page': (_s, event) => { edgePage = Math.max(0, edgePage - 1); return reply('', buildData(event?.locale)) },
        'edge-next-page': (_s, event) => { edgePage += 1; return reply('', buildData(event?.locale)) },
        'clear-filter': (_s, event) => {
          filters = { title: '', body: '', tag: '', tags: [], matchAll: false }
          page = 0
          const zh = !String(event?.locale ?? '').startsWith('en')
          return reply(zh ? '已清除筛选' : 'Filters cleared', buildData(event?.locale))
        },
        'toggle-filter-tag': (_s, event) => {
          const args = argsOf(event)
          const tag = typeof args.tag === 'string' ? args.tag : ''
          if (!tag) return []
          if (filters.tags.includes(tag)) filters.tags = filters.tags.filter((t) => t !== tag)
          else filters.tags = [...filters.tags, tag]
          page = 0
          return reply('', buildData(event?.locale))
        },
        'apply-filter': (_s, event) => {
          const v = vals(event)
          filters = {
            title: strVal(v['data.filters.title']).trim(),
            body: strVal(v['data.filters.body']).trim(),
            tag: strVal(v['data.filters.tag']).trim(),
            tags: filters.tags,
            matchAll: v['data.filters.matchAll'] === true,
          }
          page = 0
          const zh = !String(event?.locale ?? '').startsWith('en')
          return reply(zh ? '已应用筛选' : 'Filter applied', buildData(event?.locale))
        },
        'add-node': (_s, event) => {
          const zh = !String(event?.locale ?? '').startsWith('en')
          const v = vals(event)
          const title = strVal(v['data.newNode.title']).trim()
          const body = strVal(v['data.newNode.body']).trim()
          const tags = strVal(v['data.newNode.tags'])
          if (!title && !body) return reply(zh ? '标题和正文不能都为空' : 'Title and body cannot both be empty', buildData(event?.locale))
          const node = store.addNode({ title, body, tags, source: 'manual' })
          if (!node) return reply(zh ? '保存失败' : 'Failed to save', buildData(event?.locale))
          newNode = { title: '', body: '', tags: '' }
          return reply(zh ? `已添加记忆：${node.title}` : `Memory added: ${node.title}`, buildData(event?.locale))
        },
        'edit-node': (_s, event) => {
          const args = argsOf(event)
          const node = store.get().nodes.find((n) => n.id === args.id)
          if (!node) return []
          editingId = node.id
          pendingDeleteId = null
          editDraft = { title: node.title, body: node.body, tags: node.tags.join(', ') }
          return reply('', buildData(event?.locale))
        },
        'cancel-edit': (_s, event) => { editingId = null; return reply('', buildData(event?.locale)) },
        'save-edit': (_s, event) => {
          const zh = !String(event?.locale ?? '').startsWith('en')
          if (!editingId) return []
          const v = vals(event)
          const title = strVal(v['data.edit.title']).trim()
          const body = strVal(v['data.edit.body']).trim()
          const tags = strVal(v['data.edit.tags'])
          if (!title && !body) return reply(zh ? '标题和正文不能都为空' : 'Title and body cannot both be empty', buildData(event?.locale))
          const updated = store.updateNode(editingId, { title, body, tags })
          if (!updated) return reply(zh ? '节点不存在' : 'Node not found', buildData(event?.locale))
          editingId = null
          return reply(zh ? '已保存修改' : 'Saved', buildData(event?.locale))
        },
        'ask-delete': (_s, event) => {
          const args = argsOf(event)
          pendingDeleteId = args.id
          return reply('', buildData(event?.locale))
        },
        'cancel-delete': (_s, event) => { pendingDeleteId = null; return reply('', buildData(event?.locale)) },
        'delete-node': (_s, event) => {
          const zh = !String(event?.locale ?? '').startsWith('en')
          const args = argsOf(event)
          const ok = store.deleteNode(args.id)
          if (editingId === args.id) editingId = null
          pendingDeleteId = null
          return reply(ok ? (zh ? '已删除节点及其连边' : 'Node deleted') : (zh ? '节点不存在' : 'Node not found'), buildData(event?.locale))
        },
        'link-from': (_s, event) => { linkMode = 'from'; return reply('', buildData(event?.locale)) },
        'link-to': (_s, event) => { linkMode = 'to'; return reply('', buildData(event?.locale)) },
        'link-clear': (_s, event) => { linkMode = ''; linkFrom = ''; linkTo = ''; return reply('', buildData(event?.locale)) },
        'link-pick': (_s, event) => {
          const args = argsOf(event)
          if (typeof args.id !== 'string') return []
          if (linkMode === 'from') linkFrom = args.id
          else if (linkMode === 'to') linkTo = args.id
          linkMode = ''
          return reply('', buildData(event?.locale))
        },
        'add-edge': (_s, event) => {
          const zh = !String(event?.locale ?? '').startsWith('en')
          const v = vals(event)
          const relation = strVal(v['data.edgeForm.relation']).trim() || edgeDraft.relation || '关联'
          const weight = numOr(v['data.edgeForm.weight'], 1, 0.1, 5)
          if (!linkFrom || !linkTo) return reply(zh ? '请先选择起点和终点节点' : 'Pick both source and target nodes', buildData(event?.locale))
          const res = store.addEdge({ from: linkFrom, to: linkTo, relation, weight })
          if (res.error) return reply(res.error, buildData(event?.locale))
          linkFrom = ''; linkTo = ''; linkMode = ''
          edgeDraft = { relation: '关联', weight: 1 }
          return reply(zh ? '已添加连边' : 'Edge added', buildData(event?.locale))
        },
        'ask-delete-edge': (_s, event) => {
          const args = argsOf(event)
          pendingEdgeDelete = args.id
          return reply('', buildData(event?.locale))
        },
        'delete-edge': (_s, event) => {
          const zh = !String(event?.locale ?? '').startsWith('en')
          const args = argsOf(event)
          const ok = store.deleteEdge(args.id)
          pendingEdgeDelete = null
          return reply(ok ? (zh ? '已删除连边' : 'Edge deleted') : (zh ? '连边不存在' : 'Edge not found'), buildData(event?.locale))
        },
        'run-debug': (_s, event) => {
          const zh = !String(event?.locale ?? '').startsWith('en')
          const v = vals(event)
          debugQuery = strVal(v['data.debug.query']).trim()
          if (!debugQuery) {
            debugResult = null
            return reply(zh ? '请输入查询' : 'Enter a query', buildData(event?.locale))
          }
          debugResult = { query: debugQuery, ...store.search({ query: debugQuery }) }
          return reply('', buildData(event?.locale))
        },
        'save-settings': (_s, event) => {
          const zh = !String(event?.locale ?? '').startsWith('en')
          const v = vals(event)
          const form = {
            inject: v['data.settingsForm.inject'] === true,
            autoExtract: v['data.settingsForm.autoExtract'] === true,
            topK: v['data.settingsForm.topK'],
            minScore: v['data.settingsForm.minScore'],
            maxInjectChars: v['data.settingsForm.maxInjectChars'],
            vectorDim: v['data.settingsForm.vectorDim'],
            wTitle: v['data.settingsForm.wTitle'],
            wBody: v['data.settingsForm.wBody'],
            wTags: v['data.settingsForm.wTags'],
            wVector: v['data.settingsForm.wVector'],
            wGraph: v['data.settingsForm.wGraph'],
            wRecency: v['data.settingsForm.wRecency'],
          }
          const next = store.updateSettings(settingsPatchFrom(form))
          settingsForm = settingsFormFrom(next)
          if (debugQuery) debugResult = { query: debugQuery, ...store.search({ query: debugQuery }) }
          return reply(zh ? '设置已保存' : 'Settings saved', buildData(event?.locale))
        },
        'extract-session': (scope, event) => {
          const zh = !String(event?.locale ?? '').startsWith('en')
          const sessionId = typeof scope?.sessionId === 'string' ? scope.sessionId : ''
          const session = sessionId ? sessionsService()?.get?.(sessionId) : undefined
          const transcript = sessionTranscript(session)
          if (!transcript) {
            return reply(zh ? '请在一个对话里打开记忆面板后再提炼' : 'Open this panel inside a chat to extract', buildData(event?.locale))
          }
          return {
            pending: { label: zh ? '正在提炼当前对话…' : 'Extracting…', timeoutMs: 60_000 },
            result: async (signal) => {
              let added = 0
              try {
                const res = await enqueueExtract(() => extractIntoStore(transcript, 'manual', sessionId, signal))
                added = res.added
                bumpAll()
              } catch {}
              return { toast: added > 0 ? (zh ? `已提炼 ${added} 条记忆` : `Extracted ${added} memor${added === 1 ? 'y' : 'ies'}`) : (zh ? '没有提炼到新的记忆' : 'No new memories extracted') }
            },
          }
        },
      },
    })
  })

  // 请求时自动注入相关长期记忆（运行时上下文，user 角色快照，不改系统提示主体）。
  ctx.inject(['systemPrompt'], (sp) => {
    const svc = sp.systemPrompt
    if (!svc || typeof svc.context !== 'function') return
    sp.effect(() => svc.context({
      name: 'app:long-term-memory',
      order: 230,
      interpolate: false,
      text: (context) => {
        try {
          if (!latestSettings().inject) return ''
          const query = latestUserQuery(context?.session)
          if (!query) return ''
          return store.contextFor(query)
        } catch { return '' }
      },
    }), 'dsh-go-memory: prompt context')
  })

  // 监听会话事件：turn/end 自动提炼（按设置开关；临时/子代理会话跳过）。
  const turnBuffers = new Map()
  if (typeof ctx.on === 'function') {
    ctx.on('session/event', (session, event) => {
      try {
        const sid = session?.id
        if (!sid || !event) return
        let buf = turnBuffers.get(sid)
        if (event.type === 'user/message') {
          const kind = event.data?.source?.kind
          if (kind && kind !== 'user') return
          const text = messageText(event.data)
          if (!text) return
          buf = { user: text, assistant: '', sessionId: sid }
          turnBuffers.set(sid, buf)
        } else if (event.type === 'assistant/message') {
          if (!buf) return
          const text = messageText(event.data?.message ?? event.data, 3000)
          if (text) buf.assistant = text
        } else if (event.type === 'turn/end' && buf) {
          turnBuffers.delete(sid)
          const settings = latestSettings()
          if (!settings.autoExtract) return
          const user = buf.user.trim()
          const assistant = buf.assistant.trim()
          if (!user || user.length < 8) return
          if (/^你是提示词增强助手/.test(user)) return
          const header = session?.header ?? {}
          if (header.parentSession !== undefined || header.origin === 'subagent') return
          const transcript = `用户：${user.slice(0, 3000)}\n助手：${assistant.slice(0, 3000)}`
          if (transcript.length < 24) return
          enqueueExtract(async () => {
            try {
              const res = await extractIntoStore(transcript, 'auto', sid, undefined)
              if (res.added > 0) bumpAll()
            } catch {}
          })
        }
      } catch {}
    })
  }
}
