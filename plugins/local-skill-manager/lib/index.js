// Local dsh-go plugin: skill manager (categories, one-tap use, update check, duplicates).
import { createRea } from './rea.mjs'
import {
  scanSkills,
  findDuplicates,
  mergeGroup,
  deleteExtras,
  updateSkill,
  checkUpdate,
  isUpdatable,
  loadMarks,
  saveMarks,
  toggleMark,
} from './skills.js'

export const name = 'local-skill-manager'

const PAGE_SIZE = 30
const TABS = ['used', 'all', 'needed', 'update', 'dupes']
const TAB_OPTIONS = [
  { label: '使用', value: 'used' },
  { label: '全部', value: 'all' },
  { label: '需要', value: 'needed' },
  { label: '更新', value: 'update' },
  { label: '重复', value: 'dupes' },
]

const sessions = new Map()
// skill key -> { status: 'available' | 'current' | 'error', message? }
const updateChecks = new Map()

function getState(scope) {
  const key = scope?.sessionId || 'global'
  if (!sessions.has(key)) sessions.set(key, { tab: 'all', page: 0, selected: null, note: '', detailNote: '', dupNote: '' })
  return sessions.get(key)
}

function short(text, max = 20) {
  const s = String(text || '')
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}

function fmtDate(ms) {
  const d = new Date(ms)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function checkText(skill) {
  const check = updateChecks.get(skill.key)
  if (check?.status === 'available') return '有更新'
  if (check?.status === 'current') return '已最新'
  if (check?.status === 'error') return '检查失败'
  return ''
}

function buildSkillsSnapshot(state) {
  const skills = scanSkills()
  const groups = findDuplicates(skills)
  const dupKeys = new Set(groups.flatMap((g) => g.skills.map((s) => s.key)))
  const marks = loadMarks()
  const neededSet = new Set(marks.needed)
  const usedSet = new Set(marks.used)
  const updatable = skills.filter(isUpdatable)
  const tab = TABS.includes(state.tab) ? state.tab : 'all'
  state.tab = tab
  const visible = skills.filter((skill) => {
    if (tab === 'needed') return neededSet.has(skill.key)
    if (tab === 'used') return usedSet.has(skill.key)
    if (tab === 'update') return isUpdatable(skill)
    if (tab === 'dupes') return dupKeys.has(skill.key)
    return true
  })
  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE))
  if (state.page > pages - 1) state.page = pages - 1
  if (state.page < 0) state.page = 0
  const slice = visible.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE)
  const items = slice.map((skill) => {
    const needed = neededSet.has(skill.key)
    const used = usedSet.has(skill.key)
    const dup = dupKeys.has(skill.key)
    const checked = checkText(skill)
    let trailing = used ? '使用中' : needed ? '需要' : dup ? '重复' : skill.git ? 'Git' : skill.market ? '市场' : ''
    let tone = used ? 'good' : dup ? 'warn' : 'info'
    let actionId = 'open-skill'
    if (tab === 'update') {
      trailing = checked || (skill.git ? 'Git' : '市场')
      tone = checked === '有更新' ? 'warn' : checked === '已最新' ? 'good' : checked === '检查失败' ? 'bad' : 'info'
    } else if (tab === 'dupes') {
      trailing = '重复'
      tone = 'warn'
    } else if (tab === 'all') {
      trailing = used ? '使用中' : needed ? '需要' : dup ? '重复' : '点按使用'
      actionId = 'toggle-used'
    }
    return {
      title: skill.name,
      subtitle: `${skill.sourceLabel}${skill.version ? ' · v' + skill.version : ''} · ${fmtDate(skill.mtime)}`,
      trailing,
      icon: 'skill',
      tone,
      action: { id: actionId, args: { skillId: skill.key } },
    }
  })
  const hints = {
    all: '点按技能直接一键使用，再点停止',
    used: '正在使用的技能',
    needed: '标记为需要的技能，可一键全部使用',
    update: '有远端来源的技能，点按详情可检查或更新',
    dupes: '重复技能，可在下方合并或删除多余副本',
  }
  let summary
  if (skills.length === 0) summary = '没有找到技能目录'
  else if (visible.length === 0) {
    const empty = {
      used: '还没有使用中的技能，去「需要」里挑一个开始使用。',
      needed: '还没有需要的技能，去「全部」里挑一个加入需要。',
      update: '没有带远端来源的技能。',
      dupes: '没有发现重复技能。',
    }
    summary = empty[tab] || '这个分类下还没有技能'
  } else summary = `第 ${state.page + 1}/${pages} 页 · ${hints[tab]}`
  const counts = `使用 ${marks.used.length} · 需要 ${marks.needed.length} · 更新 ${updatable.length} · 重复 ${groups.length}`
  return {
    tab,
    summary,
    counts,
    useAllLabel: tab === 'needed' ? `一键使用需要 (${marks.needed.length})` : `一键使用全部 (${skills.length})`,
    items,
    note: state.note || counts,
  }
}

function buildSkillDetail(state) {
  const skills = scanSkills()
  const skill = skills.find((s) => s.key === state.selected)
  if (!skill) {
    return {
      name: '未选择技能',
      subtitle: '从「技能管理」列表点选一个技能',
      rows: [['提示', '返回列表后点按技能']],
      needLabel: '加入需要',
      useLabel: '一键使用',
      note: state.detailNote || '',
    }
  }
  const marks = loadMarks()
  const needed = marks.needed.includes(skill.key)
  const used = marks.used.includes(skill.key)
  const status = used ? '使用中' : needed ? '需要' : '未标记'
  const checked = checkText(skill)
  return {
    name: skill.name,
    subtitle: `${skill.sourceLabel}${skill.version ? ' · v' + skill.version : ''} · ${fmtDate(skill.mtime)}`,
    rows: [
      ['状态', status],
      ['来源', skill.sourceLabel],
      ['版本', skill.version || '—'],
      ['更新', checked || (isUpdatable(skill) ? '未检查' : '本地技能')],
      ['简介', skill.description ? short(skill.description, 80) : '—'],
      ['路径', skill.dir],
    ],
    needLabel: needed ? '移出需要' : '加入需要',
    useLabel: used ? '停止使用' : '一键使用',
    note: state.detailNote || '「一键使用」会同时加入需要并开始使用。',
  }
}

function buildDupesSnapshot(state) {
  const groups = findDuplicates(scanSkills())
  const items = groups.map((group) => ({
    title: `${group.name} ×${group.skills.length}`,
    subtitle: group.skills.map((s) => `${s.sourceKey}:${s.dirName}`).join(' / ').slice(0, 80),
    trailing: '点按合并',
    icon: 'archive',
    tone: 'warn',
    action: { id: 'merge', args: { groupId: group.key } },
  }))
  return {
    count: groups.length,
    tip: groups.length === 0
      ? '没有发现重复技能。'
      : `发现 ${groups.length} 组重复技能：点按分组合并，或批量删除多余副本。`,
    items,
    result: state.dupNote || '合并会保留最新版本、补齐缺失文件，被移除的副本进备份目录。',
  }
}

function findGroup(id) {
  return findDuplicates(scanSkills()).find((g) => g.key === id)
}

function mergeAll(state) {
  const groups = findDuplicates(scanSkills())
  if (groups.length === 0) {
    state.dupNote = '没有发现重复技能。'
    return { count: 0, removed: 0, backup: '' }
  }
  let removed = 0
  let backup = ''
  for (const group of groups) {
    const result = mergeGroup(group.skills)
    removed += result.removed.length
    backup = result.backup
  }
  state.dupNote = `已合并 ${groups.length} 组，移走 ${removed} 份副本到备份（${backup}）`
  return { count: groups.length, removed, backup }
}

function deleteExtrasAll(state) {
  const groups = findDuplicates(scanSkills())
  if (groups.length === 0) {
    state.dupNote = '没有发现重复技能。'
    return { count: 0, removed: 0, backup: '' }
  }
  let removed = 0
  let backup = ''
  for (const group of groups) {
    const result = deleteExtras(group.skills)
    removed += result.removed.length
    backup = result.backup
  }
  state.dupNote = `已删除 ${removed} 份多余副本，每组保留最新一份（${backup}）`
  return { count: groups.length, removed, backup }
}

export function apply(ctx) {
  ctx.inject(['dshGo'], (ctx) => {
    const rea = createRea(ctx)
    ctx.dshGo.panel('skills', {
      view: () => ({
        v: 2,
        type: 'stack',
        title: '技能管理',
        children: [
          { type: 'text', text: { $: 'data.reaStatus' }, tone: 'muted' },
          { type: 'actions', items: [
            { label: '开启 REA', action: 'rea-on', icon: 'play' },
            { label: '关闭 REA', action: 'rea-off', icon: 'stop' },
          ] },
          {
            type: 'chips',
            label: '分类',
            bind: 'data.tab',
            options: TAB_OPTIONS,
            onChange: { id: 'tab' },
          },
          { type: 'text', text: { $: 'data.summary' }, tone: 'muted' },
          { type: 'list', items: { $: 'data.items' } },
          {
            type: 'actions',
            items: [
              { label: '刷新', action: 'refresh', icon: 'refresh' },
              { label: '上一页', action: 'prev' },
              { label: '下一页', action: 'next' },
              { label: '更新全部', action: 'update-all', icon: 'download' },
            ],
          },
          {
            type: 'actions',
            items: [
              { label: { $: 'data.useAllLabel' }, action: 'use-all', icon: 'play' },
              { label: '检查更新', action: 'check-updates', icon: 'search' },
              { label: '合并重复', action: 'merge-all', icon: 'fork' },
              { label: '删除重复', action: 'delete-extra', icon: 'delete' },
            ],
          },
          { type: 'text', text: { $: 'data.note' }, tone: 'muted' },
        ],
      }),
      data: (scope, emit) => {
        return rea.subscribe(() => emit({ ...buildSkillsSnapshot(getState(scope)), ...rea.snapshot() }))
      },
      actions: {
        'rea-on': () => rea.action(true),
        'rea-off': () => rea.action(false),
        tab: (scope, event) => {
          const state = getState(scope)
          const tab = typeof event?.value === 'string' ? event.value : event?.value?.value
          if (TABS.includes(tab)) {
            state.tab = tab
            state.page = 0
          }
          return { patch: buildSkillsSnapshot(state) }
        },
        refresh: (scope) => {
          const state = getState(scope)
          state.note = '已刷新技能列表。'
          return { patch: buildSkillsSnapshot(state), toast: '已刷新' }
        },
        prev: (scope) => {
          const state = getState(scope)
          state.page = Math.max(0, state.page - 1)
          return { patch: buildSkillsSnapshot(state) }
        },
        next: (scope) => {
          const state = getState(scope)
          state.page += 1
          return { patch: buildSkillsSnapshot(state) }
        },
        'open-skill': (scope, event) => {
          const state = getState(scope)
          const skillId = event?.value?.skillId
          if (!scanSkills().some((s) => s.key === skillId)) return { toast: '技能不存在' }
          state.selected = skillId
          state.detailNote = ''
          return { open: 'panel:skill' }
        },
        'toggle-used': (scope, event) => {
          const state = getState(scope)
          const skillId = event?.value?.skillId
          const skill = scanSkills().find((s) => s.key === skillId)
          if (!skill) return { toast: '技能不存在' }
          const marks = loadMarks()
          const wasUsed = marks.used.includes(skill.key)
          if (wasUsed) {
            const usedIndex = marks.used.indexOf(skill.key)
            marks.used.splice(usedIndex, 1)
          } else {
            marks.used.push(skill.key)
            if (!marks.needed.includes(skill.key)) marks.needed.push(skill.key)
          }
          saveMarks(marks)
          const text = wasUsed ? `停止使用：${short(skill.name, 12)}` : `已一键使用：${short(skill.name, 12)}`
          state.note = text
          return { patch: buildSkillsSnapshot(state), toast: short(text, 40) }
        },
        'use-all': (scope) => {
          const state = getState(scope)
          const skills = scanSkills()
          const marks = loadMarks()
          if (state.tab === 'needed') {
            if (marks.needed.length === 0) {
              state.note = '需要栏为空，先在技能详情里加入需要。'
              return { patch: buildSkillsSnapshot(state), toast: '需要栏为空' }
            }
            let added = 0
            for (const id of marks.needed) {
              if (!marks.used.includes(id)) {
                marks.used.push(id)
                added += 1
              }
            }
            saveMarks(marks)
            const text = added > 0 ? `已一键使用 ${added} 个需要的技能` : '需要的技能都已在使用中'
            state.note = text
            return { patch: buildSkillsSnapshot(state), toast: short(text, 40) }
          }
          if (skills.length === 0) {
            state.note = '没有找到技能目录。'
            return { patch: buildSkillsSnapshot(state), toast: '没有技能' }
          }
          let added = 0
          for (const skill of skills) {
            if (!marks.used.includes(skill.key)) {
              marks.used.push(skill.key)
              added += 1
            }
          }
          saveMarks(marks)
          const text = added > 0 ? `已一键使用全部 ${added} 个技能` : '全部技能都已在使用中'
          state.note = text
          return { patch: buildSkillsSnapshot(state), toast: short(text, 40) }
        },
        'check-updates': (scope) => {
          const targets = scanSkills().filter(isUpdatable)
          const state = getState(scope)
          if (targets.length === 0) {
            state.note = '没有带远端来源的技能。'
            return { patch: buildSkillsSnapshot(state), toast: '没有可检查的技能' }
          }
          return {
            pending: { label: `正在检查 ${targets.length} 个`, timeoutMs: 60_000 },
            result: async (signal) => {
              let available = 0
              let current = 0
              let failed = 0
              const results = await Promise.all(targets.map(async (skill) => ({ skill, result: await checkUpdate(skill, { signal }) })))
              for (const { skill, result } of results) {
                updateChecks.set(skill.key, result)
                if (result.status === 'available') available += 1
                else if (result.status === 'current') current += 1
                else if (result.status === 'error') failed += 1
              }
              const note = `检查完成：有更新 ${available}，已最新 ${current}，失败 ${failed}`
              state.note = note
              return { patch: buildSkillsSnapshot(state), toast: short(note, 40) }
            },
          }
        },
        'update-all': (scope) => {
          const targets = scanSkills().filter(isUpdatable)
          const state = getState(scope)
          if (targets.length === 0) {
            state.note = '没有可更新的远端技能。'
            return { patch: buildSkillsSnapshot(state), toast: '没有可更新的技能' }
          }
          return {
            pending: { label: `正在更新 ${targets.length} 个`, timeoutMs: 60_000 },
            result: async (signal) => {
              let updated = 0
              let current = 0
              let failed = 0
              const failedNames = []
              // Each skill updates in parallel with its own timeout: one bad path never blocks the rest.
              const results = await Promise.all(targets.map(async (skill) => ({ skill, result: await updateSkill(skill, { signal }) })))
              for (const { skill, result } of results) {
                if (result.status === 'updated') {
                  updated += 1
                  updateChecks.set(skill.key, { status: 'current' })
                } else if (result.status === 'current') {
                  current += 1
                  updateChecks.set(skill.key, { status: 'current' })
                } else if (result.status === 'error') {
                  failed += 1
                  updateChecks.set(skill.key, result)
                  failedNames.push(`${skill.name}(${result.message})`)
                }
              }
              const note = failed > 0
                ? `更新完成：更新 ${updated}，最新 ${current}，失败 ${failed}：${failedNames.slice(0, 2).join('、')}`
                : `更新完成：更新 ${updated}，最新 ${current}，失败 ${failed}`
              state.note = note
              return { patch: buildSkillsSnapshot(state), toast: short(note, 40) }
            },
          }
        },
        'merge-all': (scope) => {
          const state = getState(scope)
          const result = mergeAll(state)
          if (result.count === 0) return { patch: buildSkillsSnapshot(state), toast: '没有重复技能' }
          return { patch: buildSkillsSnapshot(state), toast: short(`已合并 ${result.count} 组，移走 ${result.removed} 份副本`, 40) }
        },
        'delete-extra': (scope) => {
          const state = getState(scope)
          const result = deleteExtrasAll(state)
          if (result.count === 0) return { patch: buildSkillsSnapshot(state), toast: '没有重复技能' }
          return { patch: buildSkillsSnapshot(state), toast: short(`已删除 ${result.removed} 份多余副本`, 40) }
        },
      },
    })

    ctx.dshGo.panel('skill', {
      view: () => ({
        v: 2,
        type: 'stack',
        title: '技能详情',
        children: [
          { type: 'text', text: { $: 'data.name' }, tone: 'info' },
          { type: 'text', text: { $: 'data.subtitle' }, tone: 'muted' },
          { type: 'keyValue', items: { $: 'data.rows' } },
          {
            type: 'actions',
            items: [
              { label: { $: 'data.useLabel' }, action: 'toggle-used', icon: 'play' },
              { label: { $: 'data.needLabel' }, action: 'toggle-needed', icon: 'bookmark' },
            ],
          },
          {
            type: 'actions',
            items: [
              { label: '更新', action: 'update', icon: 'download' },
              { label: '返回', action: 'back', icon: 'reply' },
            ],
          },
          { type: 'text', text: { $: 'data.note' }, tone: 'muted' },
        ],
      }),
      data: (scope, emit) => {
        emit(buildSkillDetail(getState(scope)))
        return () => {}
      },
      actions: {
        'toggle-needed': (scope) => {
          const state = getState(scope)
          const marks = loadMarks()
          const skill = scanSkills().find((s) => s.key === state.selected)
          if (!skill) return { toast: '技能不存在' }
          const added = toggleMark(marks.needed, skill.key)
          if (!added) {
            const usedIndex = marks.used.indexOf(skill.key)
            if (usedIndex !== -1) marks.used.splice(usedIndex, 1)
          }
          saveMarks(marks)
          const text = added ? `已加入需要：${short(skill.name, 12)}` : `已移出需要：${short(skill.name, 12)}`
          state.detailNote = text
          return { patch: buildSkillDetail(state), toast: short(text, 40) }
        },
        'toggle-used': (scope) => {
          const state = getState(scope)
          const marks = loadMarks()
          const skill = scanSkills().find((s) => s.key === state.selected)
          if (!skill) return { toast: '技能不存在' }
          const wasUsed = marks.used.includes(skill.key)
          if (wasUsed) {
            const usedIndex = marks.used.indexOf(skill.key)
            marks.used.splice(usedIndex, 1)
          } else {
            marks.used.push(skill.key)
            if (!marks.needed.includes(skill.key)) marks.needed.push(skill.key)
          }
          saveMarks(marks)
          const text = wasUsed ? `停止使用：${short(skill.name, 12)}` : `已一键使用：${short(skill.name, 12)}`
          state.detailNote = text
          return { patch: buildSkillDetail(state), toast: short(text, 40) }
        },
        update: (scope) => {
          const state = getState(scope)
          const skill = scanSkills().find((s) => s.key === state.selected)
          if (!skill) return { toast: '技能不存在' }
          return {
            pending: { label: `正在更新 ${short(skill.name, 10)}`, timeoutMs: 60_000 },
            result: async (signal) => {
              const result = await updateSkill(skill, { signal })
              if (result.status === 'updated' || result.status === 'current') updateChecks.set(skill.key, { status: 'current' })
              else if (result.status === 'error') updateChecks.set(skill.key, result)
              const text = result.status === 'updated'
                ? `已更新 ${short(skill.name, 12)}`
                : result.status === 'current'
                  ? `${short(skill.name, 12)} 已是最新`
                  : result.status === 'local'
                    ? `${short(skill.name, 12)} 无远端来源，已重载`
                    : `更新失败：${short(result.message, 40)}`
              state.detailNote = text
              return { patch: buildSkillDetail(state), toast: short(text, 40) }
            },
          }
        },
        back: () => ({ open: 'panel:skills' }),
      },
    })

    ctx.dshGo.panel('dupes', {
      view: () => ({
        v: 2,
        type: 'stack',
        title: '重复技能',
        children: [
          { type: 'callout', text: { $: 'data.tip' }, tone: 'info' },
          { type: 'list', items: { $: 'data.items' } },
          {
            type: 'actions',
            items: [
              { label: '刷新', action: 'refresh', icon: 'refresh' },
              { label: '合并全部', action: 'merge-all', icon: 'fork' },
              { label: '删除多余', action: 'delete-extra', icon: 'delete' },
            ],
          },
          { type: 'text', text: { $: 'data.result' }, tone: 'muted' },
        ],
      }),
      data: (scope, emit) => {
        emit(buildDupesSnapshot(getState(scope)))
        return () => {}
      },
      actions: {
        refresh: (scope) => {
          const state = getState(scope)
          state.dupNote = '已刷新重复列表。'
          return { patch: buildDupesSnapshot(state), toast: '已刷新' }
        },
        merge: (scope, event) => {
          const groupId = event?.value?.groupId
          const group = findGroup(groupId)
          const state = getState(scope)
          if (!group) {
            state.dupNote = '该分组已不存在。'
            return { patch: buildDupesSnapshot(state), toast: '该分组已不存在' }
          }
          const { keeper, removed, backup } = mergeGroup(group.skills)
          const note = `已合并 ${group.name}：保留 ${keeper.sourceKey}:${keeper.dirName}，移走 ${removed.length} 份到备份`
          state.dupNote = `${note}（${backup}）`
          return { patch: buildDupesSnapshot(state), toast: short(note, 40) }
        },
        'merge-all': (scope) => {
          const state = getState(scope)
          const result = mergeAll(state)
          if (result.count === 0) return { patch: buildDupesSnapshot(state), toast: '没有重复技能' }
          return { patch: buildDupesSnapshot(state), toast: short(`已合并 ${result.count} 组，移走 ${result.removed} 份副本`, 40) }
        },
        'delete-extra': (scope) => {
          const state = getState(scope)
          const result = deleteExtrasAll(state)
          if (result.count === 0) return { patch: buildDupesSnapshot(state), toast: '没有重复技能' }
          return { patch: buildDupesSnapshot(state), toast: short(`已删除 ${result.removed} 份多余副本`, 40) }
        },
      },
    })
  })
}
