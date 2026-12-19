// Skill scanning, updating and duplicate handling for the dsh-go skill manager plugin.
// Pure Node, no dependencies: the engine runs this file inside the host.
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, cpSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

export function skillRoots() {
  const home = homedir()
  const roots = [
    { key: 'dsh', label: 'DSH', dir: join(dshHome(), 'skills') },
    { key: 'agents', label: 'Agents', dir: join(home, '.agents', 'skills') },
    { key: 'claude', label: 'Claude', dir: join(home, '.claude', 'skills') },
    { key: 'codex', label: 'Codex', dir: join(home, '.codex', 'skills') },
    { key: 'gemini', label: 'Gemini', dir: join(home, '.gemini', 'skills') },
    { key: 'opencode', label: 'OpenCode', dir: join(home, '.config', 'opencode', 'skills') },
  ]
  return roots.filter((r) => existsSync(r.dir))
}

function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  const out = {}
  if (!m) return out
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line)
    if (!kv) continue
    let value = kv[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1)
    out[kv[1]] = value
  }
  return out
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return undefined
  }
}

export function normalizeName(name) {
  const n = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return n || String(name || '').toLowerCase().trim()
}

export function readSkill(dir, source) {
  const skillFile = join(dir, 'SKILL.md')
  if (!existsSync(skillFile)) return undefined
  const text = readFileSync(skillFile, 'utf8')
  const fm = parseFrontmatter(text)
  const meta = readJson(join(dir, '_meta.json'))
  const market = readJson(join(dir, '.dsh-market-pro.json'))
  const stat = statSync(skillFile)
  const dirName = basename(dir)
  const name = fm.name || dirName
  return {
    key: `${source.key}:${dirName}`,
    dir,
    dirName,
    sourceKey: source.key,
    sourceLabel: source.label,
    name,
    norm: normalizeName(name),
    version: fm.version || meta?.version || '',
    description: fm.description || '',
    mtime: stat.mtimeMs,
    hash: createHash('sha256').update(text).digest('hex'),
    git: existsSync(join(dir, '.git')),
    market: market && typeof market.source === 'string' && typeof market.path === 'string' ? market : undefined,
  }
}

export function scanSkills() {
  const skills = []
  for (const source of skillRoots()) {
    let entries
    try {
      entries = readdirSync(source.dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      const skill = readSkill(join(source.dir, entry.name), source)
      if (skill) skills.push(skill)
    }
  }
  skills.sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key))
  return skills
}

export function findDuplicates(skills) {
  const byNorm = new Map()
  for (const skill of skills) {
    if (!byNorm.has(skill.norm)) byNorm.set(skill.norm, [])
    byNorm.get(skill.norm).push(skill)
  }
  const groups = []
  for (const [norm, list] of byNorm) {
    if (list.length < 2) continue
    groups.push({ key: norm, name: list[0].name, skills: [...list].sort((a, b) => b.mtime - a.mtime) })
  }
  groups.sort((a, b) => a.name.localeCompare(b.name))
  return groups
}

/** Keep the newest copy; on a tie prefer the DSH source, then alphabetical key. */
export function pickKeeper(skills) {
  return [...skills].sort((a, b) => {
    if (b.mtime !== a.mtime) return b.mtime - a.mtime
    if (a.sourceKey !== b.sourceKey) return a.sourceKey === 'dsh' ? -1 : b.sourceKey === 'dsh' ? 1 : a.sourceKey.localeCompare(b.sourceKey)
    return a.key.localeCompare(b.key)
  })[0]
}

export function backupRoot() {
  return join(dshHome(), 'dsh-go', 'skill-manager', 'backup')
}

export function marksPath() {
  return join(dshHome(), 'dsh-go', 'skill-manager', 'marks.json')
}

/** User-curated lists: skills marked as needed, and skills marked as in use. */
export function loadMarks() {
  const data = readJson(marksPath())
  const list = (value) => (Array.isArray(value) ? value.filter((x) => typeof x === 'string') : [])
  return { used: list(data?.used), needed: list(data?.needed) }
}

export function saveMarks(marks) {
  const path = marksPath()
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify({ used: [...new Set(marks.used)], needed: [...new Set(marks.needed)] }, null, 2) + '\n')
}

export function toggleMark(list, id) {
  const index = list.indexOf(id)
  if (index === -1) {
    list.push(id)
    return true
  }
  list.splice(index, 1)
  return false
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

function moveDir(dir, dest) {
  mkdirSync(dirname(dest), { recursive: true })
  try {
    renameSync(dir, dest)
  } catch {
    cpSync(dir, dest, { recursive: true })
    rmSync(dir, { recursive: true, force: true })
  }
}

function backupSkill(skill, ts) {
  const dest = join(backupRoot(), ts, `${skill.sourceKey}-${skill.dirName}`)
  moveDir(skill.dir, dest)
  return dest
}

/** Copy every file from `from` into `to` that `to` does not already have. */
function copyMissing(from, to) {
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const src = join(from, entry.name)
    const dst = join(to, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '.git' && existsSync(join(to, entry.name))) continue
      if (!existsSync(dst)) {
        mkdirSync(dst, { recursive: true })
        cpSync(src, dst, { recursive: true })
      } else if (entry.name !== '.git') {
        copyMissing(src, dst)
      }
    } else if (!existsSync(dst)) {
      cpSync(src, dst)
    }
  }
}

/** Merge a duplicate group into the newest copy, then move the copies to backup. */
export function mergeGroup(skills) {
  const keeper = pickKeeper(skills)
  const ts = stamp()
  const removed = []
  for (const skill of skills) {
    if (skill.dir === keeper.dir) continue
    copyMissing(skill.dir, keeper.dir)
    backupSkill(skill, ts)
    removed.push(skill)
  }
  return { keeper, removed, backup: join(backupRoot(), ts) }
}

/** Delete every copy except the newest, moving them to backup. */
export function deleteExtras(skills) {
  const keeper = pickKeeper(skills)
  const ts = stamp()
  const removed = []
  for (const skill of skills) {
    if (skill.dir === keeper.dir) continue
    backupSkill(skill, ts)
    removed.push(skill)
  }
  return { keeper, removed, backup: join(backupRoot(), ts) }
}

export function deleteSkill(skill) {
  const dest = backupSkill(skill, stamp())
  return { dest }
}

async function gitPull(dir, signal) {
  const { stdout, stderr } = await execFileAsync('git', ['-C', dir, 'pull', '--ff-only'], {
    timeout: 15000,
    signal,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  })
  const out = `${stdout}\n${stderr}`
  if (/Already up to date|Already up-to-date/i.test(out)) return { status: 'current' }
  return { status: 'updated' }
}

const GH_HEADERS = { Accept: 'application/vnd.github+json', 'User-Agent': 'dsh-go-skill-manager' }
const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0' }

function cleanSubPath(subPath) {
  return String(subPath || '').replace(/\\/g, '/').replace(/^\.?\/+/, '').replace(/\/+$/, '')
}

function timeoutSignal(signal, ms) {
  const timer = AbortSignal.timeout(ms)
  return signal ? AbortSignal.any([signal, timer]) : timer
}

/** Repo HEAD via git protocol: not subject to the unauthenticated GitHub API rate limit. */
async function remoteHeadSha(source, signal) {
  try {
    const { stdout } = await execFileAsync('git', ['ls-remote', `https://github.com/${source}.git`, 'HEAD'], {
      timeout: 12000,
      signal,
      env: GIT_ENV,
    })
    const sha = String(stdout).trim().split(/\s+/)[0]
    if (/^[0-9a-f]{40}$/i.test(sha)) return sha
  } catch {
    // fall through to the API
  }
  return undefined
}

async function apiLatestCommit(source, subPath, signal) {
  const res = await fetch(`https://api.github.com/repos/${source}/commits?path=${encodeURIComponent(subPath)}&per_page=1`, { headers: GH_HEADERS, signal })
  if (!res.ok) throw new Error(res.status === 403 ? 'GitHub 限流' : `GitHub ${res.status}`)
  const commits = await res.json()
  const sha = commits?.[0]?.sha
  if (!sha) throw new Error('远端没有该技能')
  return sha
}

async function latestCommit(source, subPath, signal) {
  const head = await remoteHeadSha(source, signal)
  if (head) return head
  return apiLatestCommit(source, subPath, signal)
}

function copyOverwrite(from, to) {
  mkdirSync(to, { recursive: true })
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.name === '.git') continue
    const src = join(from, entry.name)
    const dst = join(to, entry.name)
    if (entry.isDirectory()) copyOverwrite(src, dst)
    else copyFileSync(src, dst)
  }
}

/** Shallow sparse clone over git: avoids GitHub REST API rate limits entirely. */
async function gitCloneUpdate(skill, source, subPath, sha, signal) {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-skill-update-'))
  const repo = join(tmp, 'repo')
  try {
    await execFileAsync('git', ['clone', '--depth', '1', '--filter=blob:none', '--sparse', `https://github.com/${source}.git`, repo], {
      timeout: 30000,
      signal,
      env: GIT_ENV,
    })
    const { stdout: headOut } = await execFileAsync('git', ['-C', repo, 'rev-parse', 'HEAD'], { timeout: 5000, signal, env: GIT_ENV })
    if (String(headOut).trim() !== sha) {
      await execFileAsync('git', ['-C', repo, 'fetch', '--depth', '1', 'origin', sha], { timeout: 20000, signal, env: GIT_ENV })
      await execFileAsync('git', ['-C', repo, 'checkout', '--detach', sha], { timeout: 10000, signal, env: GIT_ENV })
    }
    await execFileAsync('git', ['-C', repo, 'sparse-checkout', 'set', subPath], { timeout: 20000, signal, env: GIT_ENV })
    const srcDir = join(repo, subPath)
    if (!existsSync(srcDir)) throw new Error('远端没有该技能')
    copyOverwrite(srcDir, skill.dir)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

async function githubUpdateApi(skill, source, subPath, sha, signal) {
  const treeRes = await fetch(`https://api.github.com/repos/${source}/git/trees/${sha}?recursive=1`, { headers: GH_HEADERS, signal })
  if (!treeRes.ok) throw new Error(treeRes.status === 403 ? 'GitHub 限流' : `GitHub ${treeRes.status}`)
  const tree = await treeRes.json()
  const prefix = subPath + '/'
  const files = (tree.tree || []).filter((e) => e.type === 'blob' && e.path.startsWith(prefix))
  if (files.length === 0) throw new Error('远端没有文件')
  // Download everything first so a failed request never leaves a half-written skill.
  const downloads = []
  for (const file of files) {
    const rel = file.path.slice(prefix.length)
    if (!rel || rel.startsWith('/') || rel.split('/').includes('..')) continue
    const rawRes = await fetch(`https://raw.githubusercontent.com/${source}/${sha}/${file.path}`, { signal })
    if (!rawRes.ok) throw new Error(`下载失败 ${rawRes.status}`)
    const bytes = Buffer.from(await rawRes.arrayBuffer())
    downloads.push({ rel, bytes })
  }
  if (downloads.length === 0) throw new Error('远端没有可用文件')
  for (const { rel, bytes } of downloads) {
    const dest = join(skill.dir, rel)
    if (relative(skill.dir, dest).startsWith('..')) continue
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, bytes)
  }
}

async function githubUpdate(skill, signal) {
  const { source, commit } = skill.market
  const subPath = cleanSubPath(skill.market.path)
  if (!source || !subPath) throw new Error('来源信息不完整')
  const sha = await latestCommit(source, subPath, signal)
  if (sha === commit) return { status: 'current' }
  try {
    await gitCloneUpdate(skill, source, subPath, sha, signal)
  } catch (error) {
    if (signal.aborted) throw error
    await githubUpdateApi(skill, source, subPath, sha, signal)
  }
  const metaPath = join(skill.dir, '.dsh-market-pro.json')
  const meta = readJson(metaPath) || {}
  meta.commit = sha
  writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n')
  return { status: 'updated' }
}

/**
 * Update one skill:
 * - git repo: fast-forward pull
 * - market-provenance skill: refetch the skill folder from GitHub at the latest commit
 * - anything else: local-only, reported as such
 */
export async function updateSkill(skill, { signal, timeoutMs = 15000 } = {}) {
  const combined = timeoutSignal(signal, timeoutMs)
  try {
    if (skill.git) return await gitPull(skill.dir, combined)
    if (skill.market) return await githubUpdate(skill, combined)
    return { status: 'local' }
  } catch (error) {
    const timedOut = combined.aborted && !signal?.aborted
    const message = timedOut ? '超时' : String(error?.message || error).slice(0, 120)
    return { status: 'error', message }
  }
}

export function isUpdatable(skill) {
  return Boolean(skill.git || skill.market)
}

/** Check whether a newer version is available without changing the skill. */
export async function checkUpdate(skill, { signal, timeoutMs = 15000 } = {}) {
  const combined = timeoutSignal(signal, timeoutMs)
  try {
    if (skill.git) {
      await execFileAsync('git', ['-C', skill.dir, 'fetch', '--quiet'], {
        timeout: 12000,
        signal: combined,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      })
      const { stdout } = await execFileAsync('git', ['-C', skill.dir, 'rev-list', '--count', 'HEAD..@{u}'], { timeout: 8000, signal: combined })
      return { status: Number(String(stdout).trim()) > 0 ? 'available' : 'current' }
    }
    if (skill.market) {
      const subPath = cleanSubPath(skill.market.path)
      if (!skill.market.source || !subPath) throw new Error('来源信息不完整')
      const sha = await latestCommit(skill.market.source, subPath, combined)
      return { status: sha === skill.market.commit ? 'current' : 'available' }
    }
    return { status: 'local' }
  } catch (error) {
    const timedOut = combined.aborted && !signal?.aborted
    const message = timedOut ? '超时' : String(error?.message || error).slice(0, 120)
    return { status: 'error', message }
  }
}
