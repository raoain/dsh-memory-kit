// core/brain/cortex/cortex.mjs -- the cortex step inside the brain ring. 2026-12-07:
// the ring is the brain as a whole; the model is one swappable intermediate
// gear. Removing it leaves the ring alive but less capable (less comparison,
// generation, and shifting), not a different brain. It receives a bounded ring
// snapshot and returns an opinion. Proposals remain suggestions: execution,
// memory ownership, and the life loop stay outside the model.
// The public-language mouth still belongs to the translation layer.
// It runs on the ring's rhythm, reads state, writes an auditable opinion, and
// keeps the old proposal ledger as a compatibility projection.
// The inference ENGINE is the only swappable part. It is a RECEPTOR (input port for the
// external model): it lives in core/brain/cortex/weights/<name>.mjs and must export
// `run(prompt) -> Promise<string>`. No engine => state 3 (skip), ring keeps running.
import { readFileSync, appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ROOT } from '../../foundation/root.mjs'
import { emit } from '../../foundation/bus.mjs'

const ROOT_ = ROOT
const ENGINE = process.env.COO_ENGINE || 'ollama'
const INPUT_LIMIT = Math.max(4, Math.min(16, Number(process.env.COO_CORTEX_INPUT_LIMIT || 8)))
// 2026-12-05 用户定：模型就在皮层里面（不是两个件）——core/brain/cortex/weights/<engine>.mjs。
// 不挂 receptor（那是物理输入口），也不放 system/ext（那是膜外设备）。
const ENGINE_FILE = join(ROOT_, 'core', 'brain', 'cortex', 'weights', ENGINE + '.mjs')

function readJson(rel, fallback) {
  try { return JSON.parse(readFileSync(join(ROOT_, rel), 'utf8')) } catch { return fallback }
}

// The weights are deliberately small and swappable.  Give them a bounded,
// read-only view of the loop instead of making them rediscover the state from
// one center verdict.  This is context, not a second memory or a second judge.
function readTailJsonl(rel, limit = 8) {
  try {
    const rows = readFileSync(join(ROOT_, rel), 'utf8').split(/\r?\n/).filter(Boolean)
    return rows.slice(-limit).map((line) => { try { return JSON.parse(line) } catch { return null } }).filter(Boolean)
  } catch { return [] }
}

function recentRingEvents(limit = 24) {
  return readTailJsonl('track/bus.jsonl', limit)
    .filter((x) => String(x.topic || '').startsWith('sense.') || String(x.topic || '').startsWith('center.') || String(x.topic || '').startsWith('mind.'))
    .slice(-limit)
}

const center = readJson(join('track', 'center.json'), {})
const registry = readJson(join('core', 'interface', 'registry.json'), { cells: {} })
const brain = readTailJsonl('track/brain.jsonl', 6)
const dispatch = readTailJsonl('track/dispatch.jsonl', 8)
const hippocampus = readJson(join('track', 'hippocampus.json'), {})
const nucleus = readJson(join('track', 'mind', 'nucleus.json'), {})
const mind = readJson(join('track', 'mind', 'state.json'), {})
const knownDebt = readJson(join('track', 'known-debt.json'), [])
const compact = (x) => ({
  at: x.at || null,
  src: x.src ?? x.organ ?? x.cell ?? null,
  state: x.state ?? null,
  value: x.value ?? null,
  evid: String(x.evid || x.why || x.reason || '').slice(0, 180),
})

// Self-report only: this is the cortex step confirming whether its own call
// ran. It is not the organism heartbeat; src=7/reflex owns that signal.
function selfReport(state, count, detail) {
  try { emit(23, 4, state, count, 'cortex:self-report:' + detail) } catch { /* reporting must not block ideas */ }
}
// 2026-12-05 用户：「以前解决不了才开豁免，现在只要有个历史、知道为什么豁免就行，交给大脑自己判」。
// 所以豁免清单也进皮层的输入：它能看到有几条、为什么，自己决定要不要提"复审/撤销豁免"的候选。
let exemptClaims = []
try {
  const exPath = join(ROOT_, 'track', 'misc', '完成声明-豁免清单.jsonl')
  const ex = existsSync(exPath) ? readFileSync(exPath, 'utf8') : ''
  exemptClaims = String(ex || '').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
} catch { exemptClaims = [] }

const state = {
  at: new Date().toISOString(),
  verdict: center.verdict || null,
  bySrc: center.bySrc || null,
  cells: Object.keys(registry.cells || {}).length,
  exempt_claims: {
    count: exemptClaims.length,
    items: exemptClaims.slice(-3).map((x) => ({ at: x.at || x.date || null, claim: String(x.claim_snip || x.claim || x.text || '').slice(0, 160), why: String(x.why || x.reason || '').slice(0, 160) })),
  },
  // Keep the prompt bounded: recent evidence plus the compact learned state.
  recent_brain: brain.slice(-2).map(compact),
  recent_dispatch: dispatch.slice(-3).map(compact),
  recent_input: recentRingEvents(INPUT_LIMIT).map(compact),
  hippocampus: {
    rounds: hippocampus.rounds || 0,
    needsUnderstanding: (hippocampus.needsUnderstanding || []).slice(0, 8),
  },
  nucleus: {
    round: nucleus.round || 0,
    trend: nucleus.trend || null,
    focus: nucleus.focus || null,
    integration: nucleus.integration ?? null,
    differentiation: nucleus.differentiation ?? null,
  },
  mind: {
    trend: mind.trend || null,
    chronic: mind.chronic ?? null,
    movable: mind.movable ?? null,
    last: mind.last || null,
  },
  known_debt: {
    count: Array.isArray(knownDebt) ? knownDebt.length : 0,
    items: Array.isArray(knownDebt) ? knownDebt.slice(-2).map((x) => ({ organ: x.organ || null, kind: x.kind || null, why_failed: String(x.why_failed || '').slice(0, 120) })) : [],
  },
}

if (!existsSync(ENGINE_FILE)) {
  selfReport(3, 0, 'no-engine:' + ENGINE)
  console.log('cortex: engine ' + ENGINE + ' not found; skip')
  process.exit(0)
}

const engineMod = await import(pathToFileURL(ENGINE_FILE).href)
if (typeof engineMod.run !== 'function') {
  selfReport(3, 0, 'engine-no-run')
  console.log('cortex: engine has no run(); skip')
  process.exit(0)
}

const prompt = [
  'You are the swappable thinking backend of a living-loop brain.',
  'Read the bounded ring state and form an opinion. You may explain, compare, ask for a probe, or propose a reversible move.',
  'Do not claim execution, success, or final authority. Memory is read-only. Do not invent organ ids, paths, evidence, or outcomes.',
  'Return one JSON object exactly {"summary":text,"confidence":number,"evidence":[text],"questions":[text],"proposals":[{"move":name,"why":text,"evidence":text}]}.',
  'Keep summary under 240 characters, evidence <=3 items, questions <=2, proposals <=2. The arrays may be empty. confidence must be between 0 and 1. No markdown or prose outside the JSON object.',
  JSON.stringify(state),
].join('\n\n')
let text = ''
try {
  text = await engineMod.run(prompt)
} catch (e) {
  selfReport(3, 0, 'engine-error')
  console.log('cortex: engine error: ' + (e.message || e))
  process.exit(0)
}
// First write the cortex-step opinion. The proposal ledger below is a
// compatibility projection for the current mind implementation; it is not the
// model's authority and it is not a second memory.
const OPINIONS = join(ROOT_, 'track', 'cortex-opinions.jsonl')
let opinion = { summary: '', confidence: 0, evidence: [], questions: [], proposals: [] }
const CANDS = join(ROOT_, 'track', 'cortex-candidates.jsonl')
// Small local models frequently wrap valid JSON in fences or emit one object
// per line. Accept both shapes, while retaining a strict candidate schema.
const rawText = String(text).replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
if (!rawText) {
  selfReport(3, 0, 'engine-empty')
  console.log('cortex: engine returned no content; skip')
  process.exit(0)
}
try {
  const jsonText = rawText.startsWith('{') ? rawText : (rawText.match(/\{[\s\S]*\}/)?.[0] || rawText)
  const parsed = JSON.parse(jsonText)
  if (Array.isArray(parsed)) opinion.proposals.push(...parsed)
  else if (parsed && typeof parsed === 'object') {
    opinion = {
      summary: String(parsed.summary || '').slice(0, 800),
      confidence: Math.max(0, Math.min(1, Number(parsed.confidence) || 0)),
      evidence: Array.isArray(parsed.evidence) ? parsed.evidence.map((x) => String(x).slice(0, 300)).slice(0, 8) : [],
      questions: Array.isArray(parsed.questions) ? parsed.questions.map((x) => String(x).slice(0, 300)).slice(0, 8) : [],
      proposals: Array.isArray(parsed.proposals) ? parsed.proposals : (parsed.move ? [parsed] : []),
    }
  }
} catch {
  for (const l of rawText.split(/\r?\n/)) {
    const line = l.trim().replace(/^[-*]\s*/, '')
    if (!line.startsWith('{')) continue
    try { const j = JSON.parse(line); if (j && j.move) opinion.proposals.push(j) } catch { /* skip */ }
  }
  // A small model can stop mid-JSON at the token budget. Salvage fields that
  // are already complete instead of treating the whole opinion as noise.
  const sm = rawText.match(/"summary"\s*:\s*"((?:\\.|[^"\\])*)/i)
  const cm = rawText.match(/"confidence"\s*:\s*([0-9.]+)/i)
  if (sm) { try { opinion.summary = JSON.parse('"' + sm[1] + '"').slice(0, 800) } catch {} }
  if (cm) opinion.confidence = Math.max(0, Math.min(1, Number(cm[1]) || 0))
}
if (!opinion.summary && rawText && !rawText.startsWith('{')) {
  opinion.summary = rawText.replace(/\s+/g, ' ').slice(0, 800)
  opinion.confidence = Math.max(Number(opinion.confidence || 0), 0.1)
}
const clean = opinion.proposals.filter((c) => c && typeof c === 'object' && String(c.move || '').trim())
  .slice(0, 3)
  .map((c) => ({ move: String(c.move).trim().slice(0, 80), why: String(c.why || '').slice(0, 500), evidence: String(c.evidence || '').slice(0, 500) }))
opinion.proposals = clean
appendFileSync(OPINIONS, JSON.stringify({ at: state.at, organ: 23, engine: ENGINE, ...opinion }) + '\n')
for (const c of clean) appendFileSync(CANDS, JSON.stringify({ at: state.at, organ: 23, engine: ENGINE, ...c }) + '\n')

// The cortex is deliberately not a judge, ledger, heartbeat, or dispatcher.
// It only turns the ring's read-only state into candidate ideas.  Known-debt,
// success, and life signals belong to mind/arbiter/the ring respectively.
selfReport(0, clean.length, clean.length + ' opinion-proposals')
console.log('cortex: opinion with ' + clean.length + ' proposal(s)')
