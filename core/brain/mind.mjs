// mind.mjs -- organ 21: the first prototype of the thinking layers above the brainstem.
//
// Where it sits: the brainstem (15 measure, 18 aggregate, 20 preliminary judge) uploads
// `brain.plan`. This organ is the receiver: it turns that plan into a stated conclusion,
// then a proposed move, then a check of its own conclusion. It writes to its own memory
// location (track/mind/) so the next round can read what it thought last time.
//
// Three layers, deliberately separated (2026-11-09 用户: at least three, plus cerebellum when
// a body exists):
//   L1 conclude  -- one line per item: what happened, with the number it rests on
//   L2 decide    -- a known remedy, or an explicit "cannot decide" (never invented)
//   L3 recheck   -- audit L1/L2 against what is actually on disk; demote what cannot be backed
//
// 这三层就是理论里那个环的思考段：L1 理解（把痕迹写成带依据的结论）、L2 思考（选做法、
// 给依据）、L3 总结运用（回原始记录复查，把没依据的降级）。环 = 理解 → 思考 → 总结运用，
// 痕迹回写到记忆，下一拍再读（见 track/theory 母本 §六）。现在这三层的实现还薄（模板+查表），
// 但薄不等于不是思考——它是这一环还没长厚，不是另一个东西。
//
// usage:
//   node core/mind.mjs          think once
//   node core/mind.mjs --dry    print the thought, write nothing

import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { ROOT } from '../foundation/root.mjs'
import { emit } from '../foundation/bus.mjs'
import { requestSpawn } from '../center/arbiter.mjs'
import { numOf, cellOf, everyOf } from '../foundation/organs.mjs'
import { search } from '../memory/memsearch.mjs'

const SELF = 21
const BUS = join(ROOT, 'track', 'bus.jsonl')
// 2026-11-10 闭环比想更难：想完要有人做。处置表只在 spec 里（不在这里写死），
// 谁能接哪个 remedy 由 spec.brain.mechanical 决定。
const SPEC = (() => { try { return JSON.parse(readFileSync(join(ROOT, 'core', 'spec.json'), 'utf8')) } catch { return {} } })()
const REG = (() => { try { return JSON.parse(readFileSync(join(ROOT, 'core', 'interface', 'registry.json'), 'utf8')) } catch { return { cells: {} } } })()
const REMEDY = ((SPEC.brain && SPEC.brain.mechanical) || {})
// A small, explicit decision contract.  The model (when enabled) may propose
// candidates, but this deterministic gate owns evidence, uncertainty, and the
// final permission to enter the action lane.
const DECISION = ((SPEC.brain && SPEC.brain.decision) || {})
const CONF = {
  base: Number(DECISION.base ?? 0.2),
  raw: Number(DECISION.raw ?? 0.2),
  rule: Number(DECISION.rule ?? 0.35),
  precedent: Number(DECISION.precedent ?? 0.2),
  repeat: Number(DECISION.repeat ?? 0.05),
  demotedPenalty: Number(DECISION.demoted_penalty ?? 0.4),
  worseningPenalty: Number(DECISION.worsening_penalty ?? 0.1),
  minimum: Number(DECISION.minimum ?? 0.35),
}
const MIND = join(ROOT, 'track', 'mind')
const STATE = join(MIND, 'state.json')
const OPINIONS = join(ROOT, 'track', 'cortex-opinions.jsonl')
const dry = process.argv.includes('--dry')

if (!existsSync(MIND)) mkdirSync(MIND, { recursive: true })
const day = new Date().toISOString().slice(0, 10)
const LOG = join(MIND, `${day}.jsonl`)

// 2026-11-10 大脑第一步：判不出的时候先查先例，别凭空发明做法。
// 先例来自海马体索引（track\hippocampus.json）：这个器官过去被判过几次、有没有好转过。
//   cleared > 0 → 有先例：给出"照上次好转时那条路走"，并把先例指出来
//   cleared = 0 → 没有先例：明确说"判不了，因为从没见过它好转"，不编一个 remedy
// 2026-12-05 用户：「我们下的小模型来当权重，不就是干这个的吗？然后自己选个做法，然后去执行啊，
// 执行没有去，然后再改，然后遇到好的，然后就回写成为习惯啊」。
// 所以冲突时不再写"不自己选"：把候选（每条带依据）交给权重挑一条，选中的动作走正常派活；
// 结果由 dispatch / 海马体记账，好转了就自然变成下一轮的先例（习惯）。
function weightsPick (item, options) {
  if (!options.length) return null
  const req = { id: item.id, kind: item.kind, state: item.state, options }
  const file = join(ROOT, 'track', 'misc', '.pick-req.json')
  try {
    mkdirSync(join(ROOT, 'track', 'misc'), { recursive: true })
    writeFileSync(file, JSON.stringify(req), 'utf8')
    const r = spawnSync(process.execPath, [join(ROOT, 'core', 'brain', 'cortex', 'pick.mjs'), file], { encoding: 'utf8', timeout: 300000 })
    const out = String(r.stdout || '').trim()
    if (!out) console.error('[weights] empty output: status=' + String(r.status) + ' stderr=' + String((r.stderr || '').slice(0, 300)))
    const m = out.match(/^\s*([A-Za-z0-9_\-:]+)\s*\|\s*(.*)$/)
    if (!m) return null
    const allowed = new Set(options.map((o) => String(o.move)))
    if (!allowed.has(m[1])) {
      try { appendFileSync(join(ROOT, 'track', 'misc', 'weights-pick.log'), JSON.stringify({ at: new Date().toISOString(), id: item.id, options: options.map((o) => o.move), reason: 'not-allowed', raw: out.slice(0, 200) }) + '\n') } catch { /* log is best effort */ }
      return null
    }
    const pick = { move: m[1], why: String(m[2] || '').slice(0, 200), raw: out.slice(0, 300) }
    try { appendFileSync(join(ROOT, 'track', 'misc', 'weights-pick.log'), JSON.stringify({ at: new Date().toISOString(), id: item.id, options: options.map((o) => o.move), chosen: pick.move, why: pick.why }) + '\n') } catch { /* log is best effort */ }
    return pick
  } catch (e) {
    try { appendFileSync(join(ROOT, 'track', 'misc', 'weights-pick.log'), JSON.stringify({ at: new Date().toISOString(), id: item.id, reason: 'error', raw: String(e && e.message || e).slice(0, 200) }) + '\n') } catch { /* best effort */ }
    return null
  }
}

function precedent(organ) {
  const p = join(ROOT, 'track', 'hippocampus.json')
  if (!existsSync(p)) return null
  try {
    const h = JSON.parse(readFileSync(p, 'utf8'))
    return (h.organs || {})[String(organ)] || null
  } catch { return null }
}

// 2026-11-11 用户：「那不就是细化检索过程吗？这个可以搞啊」——细化之一：**最近读过的条目不再重复读**。
// 记录在 track/mind/mem-read.json（只存最近 N 个 seq），下一轮作为 exclude 传进检索器；
// 否则环会每轮把同几条记忆喂自己一遍，看起来在读，其实没有新信息。
const MEMREAD = join(MIND, 'mem-read.json')
const MEMREAD_CAP = 20
function loadMemRead() {
  try { return (JSON.parse(readFileSync(MEMREAD, 'utf8')).seqs || []).map(String) } catch { return [] }
}
function saveMemRead(seqs) {
  const keep = [...new Set([...seqs.map(String)].filter(Boolean))].slice(-MEMREAD_CAP)
  try {
    writeFileSync(MEMREAD + '.tmp', JSON.stringify({ at: new Date().toISOString(), seqs: keep }, null, 2) + '\n', 'utf8')
    writeFileSync(MEMREAD, JSON.stringify({ at: new Date().toISOString(), seqs: keep }, null, 2) + '\n', 'utf8')
  } catch { /* 写不进不阻断这一轮 */ }
}

function memHits(needle, k = 2, exclude = []) {
  try {
    return search(String(needle), { k, exclude }).map(({ d, score }) => ({
      seq: d.seq || null,
      id: d.id,
      zone: d.zone || '',
      score: Number(score.toFixed(2)),
      content: String(d.content || '').slice(0, 80),
    }))
  } catch { return [] }
}

function newestPlan() {
  if (!existsSync(join(ROOT, 'track', 'brain.jsonl'))) return null
  const lines = readFileSync(join(ROOT, 'track', 'brain.jsonl'), 'utf8').trim().split('\n').filter(Boolean)
  if (!lines.length) return null
  try { return JSON.parse(lines[lines.length - 1]) } catch { return null }
}

function newestOpinionSince(since) {
  if (!existsSync(OPINIONS)) return null
  const cutoff = since ? Date.parse(String(since)) : 0
  try {
    const rows = readFileSync(OPINIONS, 'utf8').split(/\r?\n/).filter(Boolean)
    for (let i = rows.length - 1; i >= 0; i--) {
      let o; try { o = JSON.parse(rows[i]) } catch { continue }
      const at = Date.parse(String(o.at || ''))
      if (!cutoff || (Number.isFinite(at) && at >= cutoff)) return o
    }
  } catch { /* optional backend output */ }
  return null
}

function previousState() {
  try { return existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { rounds: 0, lastThought: null } } catch { return { rounds: 0, lastThought: null } }
}

// 2026-11-09 用户：「判断→动作→痕迹→读回→再判断，就是个精细化」「痕迹再反到记忆里面，这就是诞生出习惯」。
// 所以这里做"读回"与"习惯"：读上几轮的结论，同类问题连续判成一样就记成习惯，下一轮直接复用。
const HABITS = join(MIND, 'habits.json')
const HABIT_AFTER = 3 // 连续 3 轮判成一样 → 习惯

function loadHabits() {
  try { return existsSync(HABITS) ? JSON.parse(readFileSync(HABITS, 'utf8')) : {} } catch { return {} }
}

// 取最近几轮的历史结论（当天 + 前一天），只看 L1 的 kind
function recentKinds(max = HABIT_AFTER) {
  const out = []
  const days = existsSync(MIND)
    ? readdirSync(MIND).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort().slice(-2)
    : []
  for (const f of days) {
    let lines = []
    try { lines = readFileSync(join(MIND, f), 'utf8').trim().split('\n').filter(Boolean) } catch { continue }
    for (const line of lines) {
      try {
        const t = JSON.parse(line)
        if (t && Array.isArray(t.L1)) out.push(t)
      } catch { /* skip broken line */ }
    }
  }
  // 2026-11-09 用户：「需要一个缓冲，也就等待记忆回写之后再重新判」。
  // 所以最近一轮**不进读回**：它刚写完，还没沉淀；下一轮再看它。既有缓冲，也避免
  // 同一轮写完立刻读自己、把噪声当规律。
  if (out.length > 1) out.pop()
  return out.slice(-max)
}

const history = recentKinds()
const habits = loadHabits()

// 2026-11-09 用户：「终于到我们以前讨论的数核了……反正就是套环，然后有复写痕迹回写记忆」。
// 数核不是又一个器官，是**每轮把状态压成一个数向量，下一轮带着它读回来**：
//   cur = 本轮的量；delta = cur - prev；写回 nucleus.json，下一轮读回当 prev。
// 这样环是套着的：上一轮的数 → 这一轮的判断 → 这一轮的数 → 下一轮。
const NUCLEUS = join(MIND, 'nucleus.json')
function loadNucleus() {
  try { return existsSync(NUCLEUS) ? JSON.parse(readFileSync(NUCLEUS, 'utf8')) : null } catch { return null }
}
const prevNucleus = loadNucleus()

// 2026-11-11 用户：「1」= 让 trend=worsening 真的改动作，而不只是改报告。
// 变坏时三件事同时收紧（都写在这里，一处定义、两处消费）：
//   ① 先例不再作准（变坏说明照旧路走没用）
//   ② 无效动作的重试上限从 6 降到 3（更快停手、换做法）
//   ③ 焦点数与读记忆条数各 +1（在焦点/读取处各自消费）
const worseningFlag = String(((prevNucleus && prevNucleus.cur) || {}).trend || '') === 'worsening'
const retryLimit = worseningFlag ? 3 : 6

// 2026-11-10 回放用：--plan <file> 指定读哪份 plan（默认仍是最新 brain.jsonl），不碰真数据。
function argOf(name, dflt) {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt
}
const planFile = argOf("--plan", "")
function planFrom(path) {
  if (!existsSync(path)) return null
  const lines = readFileSync(path, "utf8").trim().split(/\r?\n/).filter(Boolean)
  if (!lines.length) return null
  try { return JSON.parse(lines[lines.length - 1]) } catch { return null }
}
const plan = planFile ? planFrom(join(ROOT, planFile)) : newestPlan()
const prev = previousState()
const thought = {
  at: new Date().toISOString(),
  round: Number(prev.rounds || 0) + 1,
  source: plan ? plan.at : null,
  L1: [],
  L2: [],
  L3: { checked: 0, demoted: [] },
  buffer: { last_trace_excluded: true, read_back: 0 },
}

// Cortex is an optional internal weight. The reasoning model driving this session
// is not a local Ollama client; only an explicitly enabled external weight may add
// candidates to this round.
const cortexSpec = ((SPEC.cortex && SPEC.cortex.model) || {})
const cortexEnv = process.env.COO_CORTEX_ENABLE
// Medium-organism default: the local weight is a cortex step, not a second
// life loop. An explicit environment value always wins for safe disable/enable.
const cortexEnabled = cortexEnv == null
  ? cortexSpec.enabled === true
  : String(cortexEnv).toLowerCase() === 'true'
let cortexSince = null
let cortexRun = null
if (!dry && plan && cortexEnabled) {
  const started = Date.now()
  cortexSince = new Date(started).toISOString()
  const r = spawnSync(process.execPath, [join(ROOT, 'core', 'brain', 'cortex', 'cortex.mjs')], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 300000,
  })
  cortexRun = { status: r.status, signal: r.signal || null, output: String(r.stdout || '').trim().slice(-240) }
  const op = newestOpinionSince(cortexSince)
  if (op) cortexRun.opinion = {
    summary: String(op.summary || '').slice(0, 800),
    confidence: Number(op.confidence || 0),
    evidence: Array.isArray(op.evidence) ? op.evidence.slice(0, 8) : [],
    questions: Array.isArray(op.questions) ? op.questions.slice(0, 8) : [],
    proposals: Array.isArray(op.proposals) ? op.proposals.slice(0, 3) : [],
  }
  thought.cortex = cortexRun
}

thought.buffer.read_back = history.length

// 2026-11-10 前额叶：一个能跨轮「握在手里」的工作区。
// 在这之前 mind 每轮要么扫全部 brain.jsonl、要么只看上一轮，没有「当前正在想的那几件」。
// 规则：容量 7；plan 里还在的续期；不在 plan 里的算办完、移出；新来的只在有空位时收（工作记忆不是队列）。
const WORKSPACE = join(ROOT, 'track', 'workspace.json')
const WORKSPACE_CAP = 7
function loadWorkspace() {
  try { return existsSync(WORKSPACE) ? JSON.parse(readFileSync(WORKSPACE, 'utf8')) : null } catch { return null }
}
const prevWorkspace = loadWorkspace()
const holding = new Map()
for (const it of (prevWorkspace && prevWorkspace.items) || []) holding.set(String(it.id), it)
const nowIds = new Set(((plan && plan.items) || []).map((x) => String(x.id)))
const dropped = []
for (const [id, it] of holding) {
  if (!nowIds.has(id)) { dropped.push({ id, says: it.says, held_rounds: Number(it.held_rounds || 0) }); holding.delete(id) }
}
for (const it of (plan && plan.items) || []) {
  const id = String(it.id)
  const kept = holding.get(id)
  if (kept) { kept.held_rounds = Number(kept.held_rounds || 0) + 1; kept.last = thought.at }
  else if (holding.size < WORKSPACE_CAP) {
    holding.set(id, { id, kind: it.kind, bucket: it.bucket, remedy: it.remedy || null, held_rounds: 1, first: thought.at, last: thought.at })
  }
}
const workspace = { at: thought.at, round: thought.round, cap: WORKSPACE_CAP, items: [...holding.values()], droppedThisRound: dropped }
thought.workspace = { held: workspace.items.length, dropped: dropped.length }

if (plan) {
  // 2026-11-11 用户：「先人的一般是机械的，我们要改成符合我们这个活体和我们这个数核有信息这种硅基特点的」。
  // 所以焦点数不再写死 2，而是**由数核的信息量决定**（数核是我们身上"带信息"的那条线）：
  //   底数 2（注意力有限，不能全量铺开）
  //   +1 若上一轮数核的 items 有变化（有新东西进来，值得多看一条）
  //   +1 若上一轮 demoted > 0（自己的结论被打回，说明这轮要多查）
  //   +1 若 trend 记着 worsening（在变坏，不能只用两条糊过去）
  // 上限 4：再多就回到"摊平"，那就不是注意力了。
  const nc = prevNucleus && prevNucleus.cur ? prevNucleus.cur : {}
  const ncd = prevNucleus && prevNucleus.delta ? prevNucleus.delta : {}
  let FOCUS = 2
  const focusWhy = ['base2']
  if (Number(ncd.items || 0) !== 0) { FOCUS += 1; focusWhy.push('items-changed') }
  if (Number(nc.demoted || 0) > 0) { FOCUS += 1; focusWhy.push('demoted>0') }
  if (String(thought.trend || nc.trend || '') === 'worsening') { FOCUS += 1; focusWhy.push('worsening') }
  // 2026-11-11 接最后一根线（`integration` / `differentiation` → 焦点）：先人做法是**增益调度**——
  // 按运行点调增益。我们的运行点：一体化高（各部分耦合紧）→ 焦点**收**（往深里看一件）；
  // 分化高（各干各的）→ 焦点**放**（要多看几件）。阈值 0.5 是当前分布的中线，可调；
  // 这条线是否真的通，看"改这两个数，焦点变不变"。
  // 2026-11-11 用户：「能进吗？能进就进」——焦点阈值也搬进 spec.brain.focus，代码里 ?? 只是兜底。
  const FOC = ((SPEC.brain && SPEC.brain.focus) || {})
  const integT = Number(FOC.integ_threshold ?? 0.5)
  const diffT = Number(FOC.diff_threshold ?? 0.5)
  const integ = Number(nc.integration || 0)
  const diff = Number(nc.differentiation || 0)
  if (integ >= integT) { FOCUS -= 1; focusWhy.push(`integ>=${integT}(narrow)`) }
  if (diff >= diffT) { FOCUS += 1; focusWhy.push(`diff>=${diffT}(widen)`) }
  FOCUS = Math.max(Number(FOC.cap_min ?? 1), Math.min(Number(FOC.cap_max ?? 4), FOCUS))
  const urgency = (x) => {
    const every = everyOf(x.id)
    if (!every) return 1e9
    const last = lastSignalTs(numOf(x.id))
    if (!last) return -1e9
    return every * 2 * 60000 - (Date.now() - last)
  }
  const urgent = (plan.items || []).slice().sort((a, b) => urgency(a) - urgency(b))
  const focusIds = new Set(urgent.slice(0, FOCUS).map((x) => String(x.id)))
  thought.focus = { cap: FOCUS, of: urgent.length, ids: [...focusIds], why: focusWhy.join('+') }
  for (const it of urgent) {
    if (!focusIds.has(String(it.id))) {
      thought.L1.push({
        id: it.id,
        says: `${it.id} kind=${it.kind} observed (out of focus)`,
        evid: `bp=${it.bp} tier=${it.tier} kind=${it.kind}`,
        rel: 'same', rel_to: `${it.id}@observed`, to: String(it.kind),
        apply: null, persp: null,
        self: 'bound: observed only, not judged this round',
        observed: true,
      })
      thought.observed = (thought.observed || 0) + 1
      continue
    }
    // 2026-11-09 修正（生物学同一条规矩）：**习惯只对良性的重复成立，有害的重复反而要升**。
    // 连续 3 轮同样的"坏了"不能记成习惯——那等于把故障学成常态（教训：基线只学 state 0/3）。
    // 所以分两种：
    //   habit   = 良性重复（kind 正常）→ 可以跳过重判
    //   chronic = 故障重复（broken/silent/late）→ 标成慢性，但不降级、不跳过
    // 结论句已改 ASCII 码（`kind=broken`），这里必须跟着改，否则 streak 永远 0、习惯永远长不出来
    const sameKind = history.filter((t) => (t.L1 || []).some((x) => x.id === it.id && String(x.says || '').includes(`kind=${it.kind}`))).length
    const isBenign = !['broken', 'silent', 'late'].includes(String(it.kind))
    const isHabit = sameKind >= HABIT_AFTER && isBenign
    const isChronic = sameKind >= HABIT_AFTER && !isBenign
    const evid = `bp=${it.bp} tier=${it.tier} kind=${it.kind}`
    // 2026-12-05 用户：「理解是整个的连接口，要把索引、思维层、权重全串起来」——
    // 这里把索引接进来：每个焦点项去记忆里查先例（器官名 + kind），命中数就是本轮的 mem。
    // 查不到也照常判（mem=0 是一个可报告的读数，不是静默跳过）。
    let memHitsNow = []
    try {
      memHitsNow = memHits(`${it.id} ${it.kind}`, 2, loadMemRead())
      if (memHitsNow.length) {
        thought.memoryRead = (thought.memoryRead || 0) + memHitsNow.length
        saveMemRead([...loadMemRead(), ...memHitsNow.map((h) => h.seq).filter(Boolean)])
      }
    } catch { memHitsNow = [] }

    // 理解的四个槽（2026-11-10 PC1）：rel=挂到既有判断上的哪种关系；apply=可证伪的预测；
    // persp=替代解释；self=这个结论的边界。缺哪个槽就是哪种没懂，不许用"复述"顶替。
    const prevSame = history
      .map((t) => (t.L1 || []).find((x) => x.id === it.id))
      .filter(Boolean)
      .pop()
    const prevBp = prevSame && prevSame.evid ? Number((String(prevSame.evid).match(/bp=(\d+)/) || [])[1]) : null
    const rel = prevSame ? (prevBp !== null && Number(it.bp) !== prevBp ? 'revise' : 'same') : 'new'
    const relTo = prevSame ? `${it.id}@${rel}` : 'none'
    // to：revise 的新值（换成了什么）；null 表示"撤掉旧结论、没有新值顶上"
    const to = rel === 'revise' ? String(it.kind) : rel === 'same' ? String(it.kind) : String(it.kind)
    // 2026-11-11 接"主线"：apply 不再是一句模板，而是**从数核 delta 长出来的预测**。
    // 三路信息（都不编）：①上一轮 backed 与本轮 backed 的差（结论被推翻了几条）②上一轮 demoted ③本轮 kind。
    // 讲得出"因为数核这一格变了，所以预期下一轮会怎样"，才叫可证伪的预测；还是模板就还是复述。
    const dBacked = Number(((prevNucleus && prevNucleus.delta) || {}).backed || 0)
    const dDemoted = Number(((prevNucleus && prevNucleus.delta) || {}).demoted || 0)
    const ncBacked = Number(((prevNucleus && prevNucleus.cur) || {}).backed || 0)
    const apply = isHabit
      ? `expect kind==${it.kind} next round (habit skips rejudge; backed was ${ncBacked}, delta ${dBacked})`
      : `expect kind!=${it.kind} next round (backed delta ${dBacked}, demoted delta ${dDemoted}; if backed stays <= ${ncBacked} the remedy did not work)`
    const persp = it.remedy
      ? `alt: unchanged if remedy=${it.remedy} fails`
      : (dDemoted > 0 ? `alt: this is leftover demotion from last round (demoted delta ${dDemoted}), not a new fault` : `alt: cadence artifact if this organ reports on a slower beat`)
    const self = `bound: window covers last few rounds; habit_after=${HABIT_AFTER}; bp is worst-of-windows`
    if (isHabit) {
      thought.L1.push({ id: it.id, says: `${it.id} kind=${it.kind} habit=true streak=${sameKind}`, evid, rel, rel_to: relTo, to, apply, persp, self, habit: true, reused_from: sameKind })
      habits[it.id] = { kind: it.kind, streak: sameKind, since: (habits[it.id] && habits[it.id].since) || thought.at }
    } else if (isChronic) {
      thought.L1.push({ id: it.id, says: `${it.id} kind=${it.kind} chronic=true streak=${sameKind}`, evid, rel, rel_to: relTo, to, apply, persp, self, chronic: true, streak: sameKind })
      habits[it.id] = { kind: it.kind, streak: sameKind, since: (habits[it.id] && habits[it.id].since) || thought.at, chronic: true }
      thought.chronic = (thought.chronic || 0) + 1
    } else {
      // 2026-11-11 抄机理第一步（RecMem：同一条记忆/现象"持续复发"才值得抽调出来）：
      // 单次读数只留数，不急着出结论。这里先把"这是第几轮连续出现"显性写进 L1，
      // **不改行为**——先让"单次 vs 复发"成为可数的东西，再决定要不要卡阈值。
      const repeatN = Number(sameKind || 1)
      thought.L1.push({ id: it.id, says: `${it.id} kind=${it.kind} ${evid}`, evid, rel, rel_to: relTo, to, apply, persp, self, repeat: repeatN, firstSighting: repeatN <= 1, mem: memHitsNow.map((h) => h.seq).filter(Boolean) })
      if (repeatN <= 1) thought.singleShot = (thought.singleShot || 0) + 1
    }

    // L2：两步并行想，再比对（借 CoT 的机理：中间步骤必须写出来、且两条路径互校）。
    // 路径一（规则）：spec.brain.mechanical 里这个器官有没有固定处方。
    // 路径二（先例）：海马体记着它好转过没有、那次跟着什么动作。
    // 一致就采纳，冲突就记 conflict 并上报——这就是「规则打架时怎么办」的第一版。
    // 规则路径：plan 带处方就用它；没带就查 spec.brain.mechanical（按器官名）
    const ruleMove = it.remedy || REMEDY[String(it.id)] || null
    const pc = precedent(it.organ)
    const cleared = pc ? Number(pc.cleared || 0) : 0
    const rate = pc && pc.seen ? cleared / pc.seen : 0
    const strong = cleared >= 2 && rate >= 0.1
    const priorMoveRaw = cleared > 0 && strong && pc.lastGoodAction && pc.lastGoodAction.reason ? `follow-prior-clear:${pc.lastGoodAction.reason}` : null
    // 2026-11-11：整体在变坏时，先例不再作准——变坏本身就证明"照旧路走"没救回来。
    // 做法不是删掉先例，而是**降级成参考**（记在 steps 里），不让它当动作依据。
    const priorMove = priorMoveRaw && !worseningFlag ? priorMoveRaw : null
    const steps = [
      { q: "is there a fixed remedy for this organ?", evidence: ruleMove ? `spec.brain.mechanical[${it.id}]=${ruleMove}` : `no entry for ${it.id}`, answer: ruleMove },
      { q: "has it ever cleared, strongly enough to reuse?", evidence: pc ? `seen=${pc.seen} cleared=${cleared} rate=${(rate * 100).toFixed(1)}%` : "no hippocampus record", answer: priorMove },
    ]
    // 2026-11-11 用户：「具体机理可以用，但是得改一下」——记忆不再给每个器官都读，
    // 只给**本轮真要动的那一条**读（先人做法：每轮只有少数进工作区）。所以这里先不读，选完再读。
    let l2 = { id: it.id, steps }
    if (ruleMove && priorMove && ruleMove !== priorMove.replace("follow-prior-clear:", "")) {
      const opts = [
        { move: ruleMove, why: `fixed remedy in spec.brain.mechanical for ${it.id}` },
        { move: priorMove, why: `it cleared before after this action (${cleared} of ${pc.seen} judgments)` },
      ]
      const pick = weightsPick(it, opts)
      if (pick) {
        l2 = { ...l2, move: pick.move, how: "weights-pick", why_code: `weights:${pick.move}`, rule_move: ruleMove, prior_move: priorMove, picked_by: "weights", pick_reason: pick.why }
      } else {
        l2 = { ...l2, move: null, how: "conflict", why_code: "conflict", rule_move: ruleMove, prior_move: priorMove }
      }
    } else if (ruleMove) {
      l2 = { ...l2, move: ruleMove, how: priorMove ? "rule+precedent-agree" : (isHabit ? "dispatch-habitual" : "dispatch"), why_code: priorMove ? "agree" : "rule" }
    } else if (priorMove) {
      l2 = { ...l2, move: priorMove, how: "precedent", why_code: `prior:${cleared}/${pc.seen}`, prior: { seen: pc.seen, cleared, kinds: pc.kinds } }
    } else if (worseningFlag && priorMoveRaw) {
      // 2026-11-11：整体在变坏 → 先例降级成参考，不当动作依据（不删，写进 why 与 prior）
      l2 = { ...l2, move: null, how: "cannot-decide", why_code: `worsening:${cleared}/${pc.seen}`, prior: { seen: pc.seen, cleared, kinds: pc.kinds }, suppressed_precedent: priorMoveRaw }
    } else if (cleared > 0) {
      l2 = { ...l2, move: null, how: "cannot-decide", why_code: `weak:${cleared}/${pc.seen}` }
    } else {
      const whyBase = pc ? `no precedent: judged ${pc.seen} time(s), never cleared` : 'no precedent record at all'
      const opts = [
        { move: 'do-nothing', why: 'leave it one round and see if it clears by itself' },
        { move: 'accept-as-known', why: 'park it as a known debt with a review date, instead of grinding on it' },
      ]
      for (const c of cortexCandsFor(it.id)) opts.push({ move: c.move, why: String(c.why || 'cortex candidate') })
      const pick = weightsPick(it, opts)
      if (pick) {
        l2 = { ...l2, move: pick.move, how: "weights-pick", why: `${whyBase}; the weights chose ${pick.move}: ${pick.why}`, picked_by: "weights", pick_reason: pick.why }
      } else {
        l2 = { ...l2, move: null, how: "cannot-decide", why: whyBase + '; weights unavailable, so nothing to try yet' }
      }
    }
    // 2026-11-11 用户：「基础的判决层和循环做好，但是他有多聪明，就要开始搞了」——
    // 皮层第一步＝**形成意见并生成候选**（现在固定处方/先例仍是下层基线）。
    // 判不了时必须先摆出"能试的几条路"，每条带自己的依据；这一步先只生成 + 排序，不派（派仍走 arbiter）。
    // 2026-11-11 用户：「基础的判决层和循环做好，但是他有多聪明，就要开始搞了」——
    // 皮层候选的执行放在"动作被判无效"之后（见下面 needs-new-move 的分支），
    // 因为只有那时才真的缺一条没试过的路。
    // 2026-11-10 用户：「要下发就得看时效性」。回放的旧数据只当想一遍，不许真派。
    if (plan && plan.replayed) { l2 = { ...l2, move: null, why_stale: "replayed input: too old to dispatch", original_move: l2.move } }
    // 2026-11-11：把「严重度/紧急度」带进 L2，后面要在多条里选一条（判断力），需要可比较的键
    l2.tier = Number(it.tier || 0)
    l2.rush = Number(it.rush || 0)
    l2.kind = it.kind || null
    l2.chronic = !!isChronic // 第二根线要用：慢性条目要能认出来
    thought.L2.push(l2)
  }
  // 2026-11-10 用户：「让他读就行了，这个是他环的一部分，这个是必跑的」——
  // 工作区里还握着、但本轮 plan 没再出现的条目也要进 L1（标 carried）：不是被忘了，是手上还放着。
  // 这样工作区才真的参与这一轮的想，而不是只写个文件。
  for (const it of workspace.items) {
    if (nowIds.has(String(it.id))) continue
    thought.L1.push({
      id: it.id,
      says: `${it.id} carried: still held from an earlier round (held ${it.held_rounds})`,
      evid: `workspace:${it.first || 'unknown'}`,
      rel: 'same',
      rel_to: `${it.id}@carried`,
      to: it.kind || null,
      apply: 'if it stays quiet next round, drop it from the workspace',
      persp: 'alt: it may be quiet because it was fixed, not because it stopped mattering',
      self: 'bound: carried means unresolved, not urgent',
      carried: true,
      bp: 0 // 工作区条目没有本轮 bp；L3 的比对会因此把它标成无依据，见下
    })
  }

  // The model opinion is a first-class cortex step inside this round, not a
  // second brain or an authority lane. Keep it as observed material so L3 can
  // record that it was read without pretending it is an organ health signal.
  const cortexOpinion = thought.cortex && thought.cortex.opinion
  if (cortexOpinion && cortexOpinion.summary) {
    thought.L1.push({
      id: 'cortex',
      says: String(cortexOpinion.summary).slice(0, 800),
      evid: `cortex-opinion:${Number(cortexOpinion.confidence || 0).toFixed(3)}`,
      observed: true,
      source: 'cortex-step',
      questions: Array.isArray(cortexOpinion.questions) ? cortexOpinion.questions.slice(0, 4) : [],
      proposals: Array.isArray(cortexOpinion.proposals) ? cortexOpinion.proposals.slice(0, 3) : [],
    })
  }

  // L3：复查（2026-11-10 用户：验证必须不看被验证的那份结论，要从原数据采样再算）。
  // 以前是拿 plan 里的 bp 比 evid——两边同一份 plan 的产物，等于自己核自己。
  // 现在改成：从 track/bus.jsonl 重读该器官最后一条原始信号，按 spec 的 2×every 自己判一次，
  // 和 L1 的说法对不上就降级（现实与逻辑不符 = 数据那条路有问题）。
  function busLastFor(organNo) {
    try {
      const lines = readFileSync(BUS, 'utf8').trim().split(/\r?\n/)
      for (let k = lines.length - 1; k >= 0; k--) {
        let r; try { r = JSON.parse(lines[k]) } catch { continue }
        if (String(r.src) === String(organNo)) return r
      }
    } catch { /* 读不到就当作没数据 */ }
    return null
  }
  const replayInput = !!(plan && plan.replayed)
  for (let i = 0; i < thought.L1.length; i++) {
    const item = thought.L1[i]
    if (item.carried || item.observed || item.user) { thought.L3.checked++; continue } // carried/observed/user 不是本轮器官判断，不重算
    thought.L3.checked++
    const organNo = numOf(item.id)
    if (replayInput) { thought.L3.recheck = thought.L3.recheck || []; thought.L3.recheck.push({ id: item.id, note: 'replayed input: independent recheck skipped (time does not match)' }); continue }
    if (!organNo) { item.demoted = true; thought.L3.demoted.push({ id: item.id, why: "no organ number, cannot re-read" }); continue }
    const cell = (REG.cells || {})[organNo] || {}
    const every = Number(cell.every || 0)
    const last = busLastFor(organNo)
    const nowMs = Date.now()
    let recomputed = "unknown"
    if (!last) recomputed = "never"
    else if (every > 0 && nowMs - Number(last.ts) > every * 2 * 60000) recomputed = "silent"
    else if (Number(last.state) >= 2) recomputed = "broken"
    else if (Number(last.state) === 1) recomputed = "late"
    else recomputed = "ok"
    // L1 里写的 kind（late/broken/silent/ok）跟着这条独立重算比一次；对不上就降级
    const said = String(item.to || (String(item.says).match(/kind=(\w+)/) || [])[1] || "")
    const agree = !said || recomputed === said || (recomputed === "ok" && said === "ok")
    thought.L3.recheck = thought.L3.recheck || []
    thought.L3.recheck.push({ id: item.id, organ: organNo, said, recomputed, last_at: last ? last.at : null })
    if (!agree) {
      item.demoted = true
      thought.L3.demoted.push({ id: item.id, why: "independent re-read says " + recomputed + " but L1 said " + said + " (source: bus.jsonl)" })
    }
  }
  // 撤回也进 L1 当原料（2026-11-10 用户：「感觉不对也一样的放回去当一个原料，这是以后的经验」）。
  // 主流把这一步删掉只留结果；我们保留"我曾判它坏"——否则下一轮从同一批痕迹会再判错一遍。
  const prevRound = history.length ? history[history.length - 1] : null
  if (prevRound && Array.isArray(prevRound.L1)) {
    const nowIds = new Set(thought.L1.map((x) => x.id))
    for (const old of prevRound.L1) {
      if (nowIds.has(old.id)) continue
      if (old.retracted) continue // 上一轮的撤回条目不再重复撤回
      thought.L1.push({
        id: old.id,
        says: `${old.id} cleared (was judged bad)`,
        rel: 'revise',
        rel_to: `${old.id}@revise`,
        to: null,
        evid: `prev_round=${prevRound.round}`,
        retracted: { at: thought.at, why: 'organ no longer in newest plan', prior: String(old.says || ''), prev_evid: String(old.evid || '') },
        apply: 'expect it stays clear next round',
        persp: 'alt: it may report again on a slower beat (every>0)',
        self: 'bound: absence in one plan is not proof of health',
      })
    }
  }
}

// 2026-11-09 用户：「先排除小脑，我们需要先他自己大脑空想也能转，以后再加小脑的其他变量进去就行」。
// 空想模式（idle）：没有新上报、没有新 plan 时，环也不能停——拿自己的痕迹和自己比，产出"这一轮我注意到什么"。
// 注意：空想只在**已有骨架**上盘自己的状态，不编新事实；每条也要带依据（哪个文件、哪一轮）。
const forceIdle = process.argv.includes('--force-idle')
if (forceIdle || thought.L1.length === 0) {
  thought.mode = 'idle'
  const prior = prevNucleus && prevNucleus.cur ? prevNucleus.cur : null
  const chronicIds = Object.entries(habits).filter(([, v]) => v.chronic).map(([k]) => k)

  thought.L1.push({ id: 'self', says: `idle round=${thought.round} prev=${prior ? prior.round : 'none'} no new report`, evid: `nucleus:${prior ? prior.round : 'none'}` })
  if (chronicIds.length) {
    thought.L1.push({ id: 'chronic', says: `chronic list n=${chronicIds.length} ids=${chronicIds.join('/')}`, evid: `habits:${chronicIds.length}` })
    thought.L2.push({ id: 'chronic', move: null, how: 'cannot-decide', why: 'chronic: no mechanical remedy' })
  } else {
    thought.L1.push({ id: 'chronic', says: 'chronic list empty', evid: 'habits:0' })
  }
  if (prior) {
    const stalled = ['items', 'backed', 'movable'].every((k) => Number(prior[k] || 0) === Number((prior[k] || 0)))
    thought.L1.push({ id: 'delta', says: stalled ? `delta none prev=${prior.round} now=${thought.round}` : `delta changed prev=${prior.round} now=${thought.round}`, evid: `nucleus:${prior.round}` })
  }
  // 空想也要过 L3：这里每条依据都指 nucleus / habits / memory，不走 plan 对齐
  thought.L3.checked = thought.L1.length

  // 2026-11-09 用户：「他没跑记忆吗？就是你读的那个」——空想不能只盘自己的数，要去读记忆库。
  // 拿慢性名单里的器官名去 memories.jsonl 里找同名的旧结论/旧教训，最多 3 条，作为"我想起的事"。
  try {
    const memFile = join(ROOT, 'memories.jsonl')
    if (existsSync(memFile) && chronicIds.length) {
      const keys = chronicIds.map((x) => String(x).toLowerCase())
      const hits = []
      for (const line of readFileSync(memFile, 'utf8').split('\n')) {
        if (!line.trim()) continue
        let m; try { m = JSON.parse(line) } catch { continue }
        // spec.records 记的是真实形状：keywords 是「装着 JSON 数组的字符串」——先解析再用，不猜类型
        const kwRaw = m.keywords
        let kwList = []
        if (Array.isArray(kwRaw)) kwList = kwRaw
        else if (typeof kwRaw === 'string') { try { const p = JSON.parse(kwRaw); if (Array.isArray(p)) kwList = p } catch { kwList = [kwRaw] } }
        const hay = `${m.content || ''} ${kwList.join(' ')}`.toLowerCase()
        if (!keys.some((k) => hay.includes(k))) continue
        hits.push({ id: m.id, content: String(m.content || '').slice(0, 60) })
      }
      const picked = hits.slice(-3)
      for (const h of picked) {
        thought.L1.push({ id: `mem:${h.id}`, says: `recall ${h.id} ${String(h.content).replace(/[^\x20-\x7E]/g, '').slice(0, 40)}`, evid: `memory:${h.id}` })
      }
      if (picked.length) thought.L2.push({ id: 'memory', move: null, how: 'recalled', why: `recall hits=${hits.length}` })
      thought.L3.checked = thought.L1.length
    }
  } catch { /* memory unreadable: idle keeps running on its own traces */ }

  for (const item of thought.L1) {
    if (!item.evid) {
      thought.L3.demoted.push({ id: item.id, why: 'idle thought without evidence' })
      item.demoted = true
    }
  }
}

let backed = thought.L1.filter((x) => !x.demoted).length
let canMove = thought.L2.filter((x) => x.move).length

// 2026-11-11 接第一根线（用户选「1」）：数核的 `movable` → 判断。
// 「能动的手」必须数**过滤之后**还剩几条（needs-new-move 挡掉的不能算），所以这个判定放在选择之后。

// 2026-11-11 用户：
//  · 排序用「离超期最近先」+「等越久权重越高」（EDF + aging，先人做法）
//  · 派了没效不要「像机器一样停」：**先发一条过去，看有没有用；没用就改做法**
// 所以：同分不报 conflict（那等于合法的瘫痪），按一条写死的次序挑；同一动作试够次数还没好转，
// 就不再派同一个，改标 needs-new-move（换做法/求新办法），环不停。
const SEVERITY = { broken: 3, silent: 2, late: 1, ok: 0 }
const RETRY_LIMIT = retryLimit // 变坏时 3、平时 6（由上面 worseningFlag 统一决定）
const heldById = new Map((workspace.items || []).map((x) => [String(x.id), Number(x.held_rounds || 0)]))

function lastSignalTs (srcId) { // 该器官最后一条原始信号（判「离超期还有多久」用）
  try {
    const lines = readFileSync(BUS, 'utf8').trim().split(/\r?\n/)
    for (let k = lines.length - 1; k >= 0; k--) {
      let r; try { r = JSON.parse(lines[k]) } catch { continue }
      if (String(r.src) === String(srcId)) return Number(r.ts)
    }
  } catch { /* 读不到就当没数据 */ }
  return null
}
// 2026-11-11: induction is a step inside L2 - count what worked, how many tries, what has never been tried.
const REASON_CACHE = new Map()
function reasonsFor (id) {
  const key = String(id)
  if (REASON_CACHE.has(key)) return REASON_CACHE.get(key)
  const out = {}
  try {
    for (const line of readFileSync(join(ROOT, 'track', 'dispatch.jsonl'), 'utf8').trim().split(/\r?\n/)) {
      if (!line) continue
      let r; try { r = JSON.parse(line) } catch { continue }
      if (String(r.cell) !== key || !r.ok) continue
      const why = String(r.reason || 'unknown')
      out[why] = (out[why] || 0) + 1
    }
  } catch { /* no history */ }
  REASON_CACHE.set(key, out)
  return out
}
function inductionFor (id, remedy) {
  const tried = reasonsFor(id)
  const total = Object.values(tried).reduce((a, b) => a + b, 0)
  const never = remedy && !tried[remedy] ? remedy : null
  return { tried, total, neverTried: never }
}

function attemptsOf (id, reason) { // 同一个 (器官, 动作) 已经派过几次
  try {
    const lines = readFileSync(join(ROOT, 'track', 'dispatch.jsonl'), 'utf8').trim().split(/\r?\n/)
    let n = 0
    for (const line of lines) {
      let r; try { r = JSON.parse(line) } catch { continue }
      if (String(r.cell) === String(id) && String(r.reason || '') === String(reason || '') && r.ok) n++
    }
    return n
  } catch { return 0 }
}
// 2026-12-05: 皮层的候选（track/cortex-candidates.jsonl）作为 L2 的额外车道。
// 只读、只加候选；选不选仍由打分决定；选中后写 consumed 防止重复。
// 2026-12-05: 皮层候选被选中后需要执行器。命中的是哪个器官就从 candidate 名字里取
// （organ_18_consolidate / consolidate），按 registry 找 path，直接起那一个器官，
// 记一行 dispatch（from: mind, reason: cortex）。没有执行器就如实标 no-executor。
function dispatchCortexMove (x, move, reason = 'cortex', whyText = 'spawned from cortex candidate') {
  const m = String(move).match(/organ[_-]?(\d+)/) || String(move).match(/(\d+)/)
  let num = m ? m[1] : null
  const name = String(move).replace(/^organ[_-]?\d+[_-]?/, '')
  let cell = null
  try {
    const reg = JSON.parse(readFileSync(join(ROOT, 'core', 'interface', 'registry.json'), 'utf8'))
    const cells = reg.cells || {}
    if (num && cells[num]) cell = cells[num]
    if (!cell) for (const k of Object.keys(cells)) if (cells[k] && String(cells[k].id) === name) { cell = cells[k]; num = k; break }
  } catch { cell = null }
  if (!cell || !cell.path) return { ok: false, why: 'no-executor:' + move }
  const full = join(ROOT, cell.path.replace(/\//g, '\\'))
  if (!existsSync(full)) return { ok: false, why: 'path-missing:' + cell.path }
  const sent = requestSpawn({ from: 'mind', id: String(cell.id || num), path: cell.path, reason: `${reason}:${move}`, rush: 0, tier: 0 })
  return { ok: sent.ok === true, executed: sent.receipt?.ok === true, receipt: sent.receipt || null, why: sent.ok ? `released:${cell.id || num}` : (sent.why || whyText) }
}
function cortexCandsFor (id) {
  if (!cortexEnabled) return []
  const num = String(numOf(id) || id)
  const needle = 'organ_' + num
  const seen = new Set()
  const completed = new Set()
  try {
    for (const l of readFileSync(join(ROOT, 'track', 'cortex-consumed.jsonl'), 'utf8').split(/\r?\n/)) {
      if (l.trim()) { try { seen.add(JSON.parse(l).move) } catch {} }
    }
  } catch { /* 没有 consumed 就是都没用过 */ }
  try {
    for (const l of readFileSync(join(ROOT, 'track', 'dispatch.jsonl'), 'utf8').split(/\r?\n/)) {
      if (!l.trim()) continue
      try {
        const d = JSON.parse(l)
        if (d.ok === true && String(d.why || '').startsWith('receipt:')) {
          const reason = String(d.reason || '')
          if (reason.startsWith('cortex:')) completed.add(reason.slice('cortex:'.length).split(':')[0])
        }
      } catch { /* skip malformed receipt */ }
    }
  } catch { /* no dispatch log means no completed candidate */ }
  const out = []
  try {
    const lines = readFileSync(join(ROOT, 'track', 'cortex-candidates.jsonl'), 'utf8').split(/\r?\n/)
    for (const l of lines.slice(-200)) {
      if (!l.trim()) continue
      let c = null
      try { c = JSON.parse(l) } catch { continue }
      if (!c || !c.move || seen.has(c.move) || completed.has(String(c.move))) continue
      if (cortexSince && (!c.at || Number.isNaN(Date.parse(String(c.at))) || Date.parse(String(c.at)) < Date.parse(cortexSince))) continue
      if (!String(c.move).includes(needle) && !String(c.move).includes(String(id))) continue
      out.push({ move: String(c.move), why: 'cortex: ' + String(c.why || ''), evidence: String(c.evidence || ''), from_cortex: true })
      if (out.length >= 3) break
    }
  } catch { /* 没有候选就空 */ }
  return out
}
function clearedOf (id) {
  try {
    const h = JSON.parse(readFileSync(join(ROOT, 'track', 'hippocampus.json'), 'utf8'))
    const organs = h.organs || {}
    // hippocampus 的 organs 按器官编号存（'18'），L2 里的 id 是名字（'consolidate'）——用 organs.mjs 换号
    const num = numOf(id) || String(id)
    const o = organs[num] || organs[String(id)] || {}
    return Number(o.cleared || 0)
  } catch { return 0 }
}
// EDF：松弛 = 2×every − 已经过去多久（越小越急）；没上报过 = 最急；按需器官（every=0）按 held 排
function laxityOf (x) {
  const every = everyOf(x.id)
  if (!every) return 1e9 // 按需器官没有超期概念，排在有节律的后面
  const last = lastSignalTs(numOf(x.id))
  if (!last) return -1e9
  return every * 2 * 60000 - (Date.now() - last)
}
const moveKey = (x) => [laxityOf(x), -Number(x.rush || 0), -SEVERITY[String(x.kind)] || 0, -(heldById.get(String(x.id)) || 0)]

// 先剔掉「同一个动作已经试够次数、也没好转」的候选：不派同一个，要求换做法（环不停）
// Normalize every L2 item into the same tool-like contract before ranking:
// evidence -> confidence -> gate -> action.  This keeps the ring formula in
// charge even when an optional cortex contributes a candidate.
const l1ById = new Map(thought.L1.map((x) => [String(x.id), x]))
const clamp01 = (n) => Math.max(0, Math.min(1, Number(n) || 0))
for (const x of thought.L2) {
  const l1 = l1ById.get(String(x.id)) || null
  const steps = Array.isArray(x.steps) ? x.steps : []
  const ruleEvidence = steps.some((s) => s && s.answer && String(s.evidence || '').includes('spec.brain.mechanical'))
  const priorEvidence = steps.some((s) => s && s.answer && String(s.evidence || '').includes('cleared='))
  const rawEvidence = !!(l1 && /\bbp=/.test(String(l1.evid || '')))
  const repeat = Number((l1 && l1.repeat) || (l1 && l1.reused_from) || 0)
  let confidence = CONF.base
  if (rawEvidence) confidence += CONF.raw
  if (ruleEvidence) confidence += CONF.rule
  if (priorEvidence) confidence += CONF.precedent
  if (repeat > 1) confidence += CONF.repeat
  if (worseningFlag) confidence -= CONF.worseningPenalty
  const demoted = !!(l1 && l1.demoted)
  if (demoted) confidence -= CONF.demotedPenalty
  confidence = clamp01(confidence)
  x.evidence = {
    raw: rawEvidence,
    rule: ruleEvidence,
    precedent: priorEvidence,
    repeat,
    independent_recheck: !demoted,
  }
  x.confidence = Number(confidence.toFixed(3))
  if (demoted) {
    x.gate = { open: false, why: 'independent recheck demoted the L1 claim' }
    if (x.move) x.blocked_move = x.move
    x.move = null
    x.how = 'recheck-blocked'
    x.why_code = String((x.why_code || '') + '|recheck-blocked')
  } else {
    x.gate = { open: true, why: confidence >= CONF.minimum ? 'evidence threshold met' : 'no action selected yet' }
  }
}

const allCands = thought.L2.filter((x) => x && x.move && x.gate && x.gate.open)
const cands = []
for (const x of allCands) {
  const tried = attemptsOf(x.id, String(x.move).replace('follow-prior-clear:', ''))
      x.induction = inductionFor(x.id, REMEDY[String(x.id)] || null)
  const cleared = clearedOf(x.id)
  // 判「没效」不看绝对次数，看好转率：试了 20 次只 clear 过 1 次，仍然算没效
  const ineffective = tried >= RETRY_LIMIT && cleared * 5 < tried
  if (ineffective) {
    x.original_move = x.move
    x.move = null
    x.how = 'needs-new-move'
    x.why_code = `tried:${tried}/${RETRY_LIMIT}`
    x.needs_new_move = true
    // 2026-11-11 用户：「基础判决层和循环做好，但他有多聪明，就要开始搞了」——
    // 判不了/判无效时**必须摆出能试的几条路**（这是皮层的生成，不是再换层）：每条带依据，先只生成不派。
    const lanes = [
      { move: 'raise-threshold', why: 'maybe the threshold is wrong, not the organ', evidence: `kind=${x.kind}` },
      { move: 'do-nothing', why: 'leave it one round and see if it clears by itself', evidence: `every=${everyOf(x.id)}min` },
      // 2026-11-11 用户：「想不通就别想，想想别的——只要不是致死或很急的东西」——
      // 这条是**系统自己能执行的动作**（不是空想）：登记成已知欠账 + 定复查期，写 track/known-debt.json。
      // 只对"不急"的开放（不是 broken/silent，且 rush < 2）；真急的不许挂账。
      { move: 'accept-as-known', why: 'park it as a known debt with a review date, instead of grinding on it', evidence: `kind=${x.kind} rush=${x.rush || 0}` },
    ]
    // 皮层车道：模型给的候选（普通动作），分数固定偏低——先让固定三条把常事做掉。
    // 2026-12-05: 卡住时（needs-new-move）让皮层候选压过"跳过"——它的用处就是给出第四条路；
    // 平时皮层候选分数低，先让固定三条把常事做掉。
    const CLANES = ((SPEC.brain && SPEC.brain.lanes) || {})
    let ci = 0
    for (const c of cortexCandsFor(x.id)) {
      const base = x.needs_new_move ? Number(CLANES.cortex_stuck ?? 0.9) : Number(CLANES.cortex ?? 0.45)
      c.score = Number((base - ci * 0.02).toFixed(3))
      ci++
      lanes.push(c)
    }
    // 2026-12-05 用户：「不然我们下小模型干嘛？」——换做法这一步也交给权重挑，不再只靠分数挑。
    const pickOpts = lanes.map((l) => ({ move: l.move, why: l.why || '' }))
    const pick = weightsPick({ id: x.id, kind: x.kind, state: x.state }, pickOpts)
    if (pick) {
      const fromCortex = lanes.some((l) => l.from_cortex && String(l.move) === String(pick.move))
      lanes.push({ move: pick.move, why: `weights pick: ${pick.why}`, evidence: 'weights', picked_by: 'weights', score: 1.0, from_cortex: fromCortex })
    }
    const pcd = precedent(numOf(x.id))
    const seenSeen = pcd ? Number(pcd.seen || 0) : 0
    const rateNow = seenSeen > 0 ? cleared / seenSeen : 0
    const scoreRerun = Number((rateNow / (1 + tried / 10)).toFixed(3))
    // 2026-11-11：这两个阈值原来写在这里，是"第二套标准"（用户：通用的一套标准只许在一个文件）。
    // 现在从 spec.brain.lanes 读；缺省值只是兜底，不是定义。
    const LANES = ((SPEC.brain && SPEC.brain.lanes) || {})
    const scoreThreshold = String(x.kind) === 'late' ? Number(LANES.threshold_late ?? 0.5) : Number(LANES.threshold_other ?? 0.15)
    const scoreWait = (['late', 'broken', 'silent'].includes(String(x.kind)) ? Number(LANES.wait_late ?? 0.05) : Number(LANES.wait_other ?? 0.4))
    lanes[0].score = scoreThreshold
    lanes[1].score = scoreWait
    // 挂账：不急才给分（0.6 高于 raise-threshold 的 0.5）；急的（broken/silent 或 rush>=2）给 0，不许挂账。
    const urgent = ['broken', 'silent'].includes(String(x.kind)) || Number(x.rush || 0) >= 2
    lanes[2].score = urgent ? 0 : Number(LANES.accept_known ?? 0.6)
    // 2026-11-11 用户：「这个玩意几次都没成功，直接跳到下一条，再其他做完再上来不就好了吗？只要不是很急的东西」——
    // 非急的东西**失败一次就跳过**（跳到别的条目，等它自己好；不是重试，也不是同时看）。
    // 急的不适用：急的仍走重试上限（变坏 3 / 平时 6）。跳过时选 do-nothing，理由写清"不是急事，先放着"。
    if (!urgent && tried >= 1) {
      lanes[1].score = Number(LANES.skip_not_urgent ?? 0.8)
      lanes[1].why = 'not urgent and already tried once: skip it this round, do the others, come back later'
    }
    const ranked = lanes.slice().sort((a, b) => b.score - a.score)
    const best = ranked[0]
    const second = ranked[1] || { score: 0 }
    if (best.score <= 0.05 || Math.abs(best.score - second.score) < 0.01) {
      // 排不出来就明说排不出来，不猜
      x.decision = { chosen: null, how: 'cannot-decide', why: `no lane scores clearly (${ranked.map((l) => `${l.move}=${l.score}`).join(', ')})`, ranked: ranked.map((l) => ({ move: l.move, score: l.score })) }
      x.why_code = String((x.why_code || '') + '|tie')
    } else {
      x.decision = { chosen: best.move, how: 'scored', why: `highest score among ${lanes.length} lanes (${best.move}=${best.score}, runner-up ${second.move}=${second.score})`, ranked: ranked.map((l) => ({ move: l.move, score: l.score })) }
      x.why_code = String((x.why_code || '') + '|chose:' + best.move)
      // 2026-12-05：这一格若由权重定的，就把它记成 weights-pick（不是"分数最高"）。
      if (best.picked_by === 'weights') {
        x.how = 'weights-pick'
        x.picked_by = 'weights'
        x.pick_reason = String(best.why || '')
        x.move = best.move
      }
      thought.decided = (thought.decided || 0) + 1
      if (best.from_cortex) {
        const sent = dry ? { ok: false, why: 'dry-run' } : dispatchCortexMove(x, best.move)
        x.cortex_dispatch = sent
        if (sent.executed) {
          thought.dispatched = (thought.dispatched || 0) + 1
        }
      }

      // 皮层候选被选中 -> 记 consumed，避免下一轮反复同一句
      // 2026-12-05：`accept-as-known` 选中后没人执行（用户：「你倒是接啊」）。
      // 它该做的事件只有一件：把这条登记成欠账 + 定复查期，写 track\known-debt.json。
      if (String(best.move) === 'accept-as-known' && !dry) {
        try {
          const DEBT = join(ROOT, 'track', 'known-debt.json')
          let kd = []
          try { kd = JSON.parse(readFileSync(DEBT, 'utf8')) } catch { kd = [] }
          const now = Date.now()
          const dup = kd.some((r) => String(r.organ) === String(x.id) && (now - Date.parse(r.at) < 86400000))
          if (!dup) {
            kd.push({
              at: new Date(now).toISOString(), organ: String(x.id), kind: String(x.kind),
              why_failed: String(x.why_code || x.why || '').slice(0, 300),
              review_after: new Date(now + 86400000).toISOString(),
              from: 'mind', move: 'accept-as-known', picked_by: best.picked_by || 'scored',
            })
            writeFileSync(DEBT, JSON.stringify(kd, null, 2) + '\n', 'utf8')
            appendFileSync(join(ROOT, 'track', 'dispatch.jsonl'), JSON.stringify({
              at: new Date(now).toISOString(), from: 'mind', cell: String(x.id), reason: 'known-debt',
              rush: 0, tier: 0, move: 'accept-as-known', ok: true, why: 'parked as a known debt with a review date',
            }) + '\n')
          }
        } catch { /* 记账写不进不阻断判断 */ }
      }
    }
  }
}

// 2026-11-11 接第一根线（`movable` → 判断）：数的必须是**过滤之后**还剩几条能动（needs-new-move 挡掉的不算）。
// 上一轮 0、这一轮还 0 ＝ 卡住：不是没坏，是没有合法动作 → 当场报「要新做法」并进 escalate（wake 会摆出来）。
const effectiveMovable = cands.length
const prevMovable = Number(((prevNucleus && prevNucleus.cur) || {}).movable || 0)
if (prevMovable === 0 && effectiveMovable === 0) {
  thought.stuck = { prev_movable: prevMovable, now_movable: effectiveMovable, why: 'no legal move two rounds in a row: a new move is needed' }
  if (!dry) try {
    appendFileSync(join(ROOT, 'track', 'escalate.jsonl'), JSON.stringify({
      at: new Date().toISOString(), organ: 'ring', diagnosis: 'no-legal-move',
      why_failed: 'movable=0 for two rounds in a row', next: 'rethink: propose a move the ring has not tried', from: 'mind'
    }) + '\n', 'utf8')
  } catch { /* 写不进不阻断 */ }
}

// 2026-11-11 接第二根线（`chronic` → 判断）：慢性条目变多 = 坏了还一直躺着，不该继续"观察"。
// 线传导的是"本轮慢性几条"，用法：比上一轮多 → 所有慢性条目标 `escalate:'chronic-rising'` 并上报。
const prevChronic = Number(((prevNucleus && prevNucleus.cur) || {}).chronic || 0)
const chronicNow = Number(thought.chronic || 0)
if (chronicNow > prevChronic) {
  thought.chronicRising = { prev: prevChronic, now: chronicNow }
  for (const x of thought.L2) {
    if (!x.chronic) continue
    x.escalate = 'chronic-rising'
    x.why_code = String((x.why_code || '') + '|chronic:' + prevChronic + '->' + chronicNow)
  }
  if (!dry) try {
    appendFileSync(join(ROOT, 'track', 'escalate.jsonl'), JSON.stringify({
      at: new Date().toISOString(), organ: 'ring', diagnosis: 'chronic-rising',
      why_failed: `chronic ${prevChronic} -> ${chronicNow}: the same organs stay broken`, next: 'escalate: a human or a new layer has to say what good looks like', from: 'mind'
    }) + '\n', 'utf8')
  } catch { /* 写不进不阻断 */ }
}

// 2026-11-11 接第三根线（`habits` → 判断）：先人做法是**记忆化 + 失效条件**（命中有多快，失效就得有多准）。
// 我们的用法：习惯命中才允许跳过重判（`dispatch-habitual`）；但**习惯数在掉**（学到的东西在丢）时必须强制重判，
// 否则等于拿一份已经失效的缓存继续当答案。
const prevHabits = Number(((prevNucleus && prevNucleus.cur) || {}).habits || 0)
const nowHabits = Object.keys(habits).length
if (prevHabits > nowHabits) {
  thought.habitLoss = { prev: prevHabits, now: nowHabits }
  for (const x of thought.L2) {
    if (x.how !== 'dispatch-habitual') continue
    x.how = 'dispatch'
    x.why_code = String((x.why_code || '') + '|habit-lost:' + prevHabits + '->' + nowHabits)
  }
}

// 2026-11-11 用户：「先活着，才谈意识」——数核必须被读回才算承重，
// 并让它真的影响输出（summary + 上报 state），不再只是写进 nucleus.json 完事。
const priorCur = prevNucleus && prevNucleus.cur ? prevNucleus.cur : null
const trend = !priorCur
  ? 'unknown'
  : (Number(backed) < Number(priorCur.backed || 0) || thought.L3.demoted.length > Number(priorCur.demoted || 0))
    ? 'worsening'
    : Number(backed) > Number(priorCur.backed || 0) ? 'improving' : 'flat'
thought.trend = trend

// 2026-11-10 闭环：想完了要有人做。L2 里凡是"照先例"给出的做法，走同一条下传口（arbiter）
// 去派活——冷却和"一次只放一个"都还在那里，不在这里重写。做完把"有没有派出去"记回 L2，
// 下一轮和 dispatch.jsonl 一起就能回答"我上轮想的有没有被执行"。
for (const mv of thought.L2) {
  if (!mv.move || !String(mv.move).startsWith('follow-prior-clear:')) continue
  const reason = String(mv.move).slice('follow-prior-clear:'.length)
  const target = Object.entries(REMEDY).find(([, r]) => r === reason)
  if (!target) { mv.dispatched = false; mv.why_not = `no organ in spec.brain.mechanical maps to ${reason}`; continue }
  const cell = cellOf(target[0])
  if (!cell || !cell.path) { mv.dispatched = false; mv.why_not = 'target organ has no path'; continue }
  const v = requestSpawn({ from: SELF, id: cell.id, path: cell.path, reason, rush: 2, tier: 2 })
  mv.dispatched = v ? v.ok === true : false
  mv.executed = v ? v.receipt?.ok === true : false
  mv.dispatch = v || null
}
thought.dispatched = thought.L2.filter((x) => x.dispatched).length

// 2026-11-11 用户：「那就是已判决无执行嘛，怎么解决」——决定必须有人接。
// 先人智慧三套（这一条照 reconcile + outbox + 死信来）：
//   ① outbox：决定就当"待发消息"写下来，谁执行谁销账；② reconcile：每轮拿"决定"和"实际派活"对账，
//   对不上就补派或上报；③ 死信：执行不了的（没执行者/没人认领）不许静默，必须进 escalate 被人看见。
// 做法：needs-new-move 选出的 `rerun-<器官>` 也走同一条下传口（arbiter，冷却与唯一下传口都还在那里）；
// `raise-threshold` 明确标 no-executor（改阈值＝改判据＝归人），并进 escalate 点名等人。
for (const x of thought.L2) {
  if (!x.decision || !x.decision.chosen) continue
  const chosen = String(x.decision.chosen)
  if (chosen === 'raise-threshold') {
    x.dispatched = false
    x.no_executor = true
    x.why_not = 'changing a threshold changes a criterion: that belongs to the person, not to this layer'
    if (!dry) try {
      appendFileSync(join(ROOT, 'track', 'escalate.jsonl'), JSON.stringify({
        at: new Date().toISOString(), organ: String(x.id), tried: chosen, tried_times: 1,
        diagnosis: 'no-executor', why_failed: 'raise-threshold has no executor by design (criterion change is the person\'s call)',
        next: 'person decides: adjust the threshold in spec, or drop this candidate', from: 'mind',
      }) + '\n', 'utf8')
    } catch { /* 写不进不阻断 */ }
  }
}
// 对账（reconcile）：本轮"决定了要做"的条数 vs 真正派出去的条数；对不上就明写，不许当没发生。
// 两种"没动手"都要有，但它们是不同的东西（2026-11-11 用户：「一个是布急然后目前想不通下一个，一个是根本走不通得记上」）：
//   self-deferred：不急、先放着 → 有期限，靠下一轮回来（do-nothing）
//   escalated   ：根本走不通、必须记上 → 靠人回来（no_executor）
// 两者都算"已处理"；missed 只统计「既没做、也没上报」——那才是真故障。
const decidedN = thought.L2.filter((x) => x.decision && x.decision.chosen).length
const selfDeferred = thought.L2.filter((x) => x.decision && x.decision.chosen === 'do-nothing').length
const escalated = thought.L2.filter((x) => x.no_executor).length
const executedNow = thought.L2.filter((x) => x.executed).length
const handledN = selfDeferred + escalated + executedNow
thought.reconcile = { decided: decidedN, handled: handledN, selfDeferred, escalated, executed: executedNow, missed: Math.max(0, decidedN - handledN) }
thought.dispatched = thought.L2.filter((x) => x.dispatched).length
thought.decision = {
  candidates: allCands.length,
  gated: thought.L2.filter((x) => x.gate && x.gate.open === false).length,
  confidence_mean: allCands.length
    ? Number((allCands.reduce((sum, x) => sum + Number(x.confidence || 0), 0) / allCands.length).toFixed(3))
    : 0,
  minimum: CONF.minimum,
}
// 2026-12-05 用户：「把这个输入直接接到思考那边，然后思考自己给他下达，中枢来派，收集事情，再给出回应」。
// 所以这里只做三件：L1 写结论（谁要求什么）、L2 判（只用他的处方表）、把裁决交给中枢（requestSpawn），
// 自己不起进程——派是中枢的活。
function handleUserInputs (thought) {
  // 2026-12-05 用户：「我不是已经有输入装置、也有判断，你没回写吗？」
  // 环的闭合在“起点读上一圈的痕迹”：先把上一轮的派活结果读回来，再处理这一轮的新输入。
  try {
    const OUT = join(MIND, 'outcomes.jsonl')
    const rows = readFileSync(OUT, 'utf8').trim().split(/\r?\n/).filter(Boolean).slice(-5)
    for (const l of rows) {
      try {
        const o = JSON.parse(l)
        thought.L1.push({
          id: String(o.target || 'user'),
          says: `read-back: last round asked target=${o.target} action=${o.code} -> ${o.ok ? 'dispatched' : 'held:' + (o.why || '')}`,
          evid: 'outcomes.jsonl', rel: 'same', rel_to: 'last-round', to: String(o.code),
          apply: null, persp: null, self: 'bound: this is the write-back of my own previous action',
        })
      } catch { /* skip bad line */ }
    }
  } catch { /* 第一圈没有回写 */ }

  const CUR = join(MIND, 'user-cursor.json')
  let start = 0
  try { start = Number(JSON.parse(readFileSync(CUR, 'utf8')).line || 0) } catch { start = 0 }
  let lines = []
  try { lines = readFileSync(join(ROOT, 'track', 'bus.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean) } catch { lines = [] }
  for (let i = start; i < lines.length; i++) {
    let o = null
    try { o = JSON.parse(lines[i]) } catch { continue }
    if (!o || o.topic !== 'sense.action') continue
    const c = Array.isArray(o.counts) ? o.counts : []
    const target = Number(c[0] || 0)
    const code = Number(c[1] || 0)
    thought.L1.push({
      id: target || 'user', says: `user asked: action=${code} target=${target || '-'}`,
      evid: `sense.action code=${code}`, rel: 'new', rel_to: 'user@now', to: String(code),
      apply: null, persp: null, self: 'bound: user request; judged by the prescription table only',
    })
    if (!target) {
      thought.L2.push({ id: 'user', steps: [], move: null, how: 'cannot-decide', why: 'no target organ in the request' })
      continue
    }
    let cell = null
    let cellName = ''
    try {
      const reg = JSON.parse(readFileSync(join(ROOT, 'core', 'interface', 'registry.json'), 'utf8'))
      cell = (reg.cells || {})[String(target)] || null
      cellName = String((cell && cell.id) || '')
    } catch { cell = null }
    const remedy = REMEDY[cellName] || REMEDY[String(target)] || null
    if (!cell || !cell.path) {
      thought.L2.push({ id: String(target), steps: [], move: null, how: 'cannot-decide', why: 'target organ has no path (reserved slot) or is unknown' })
      continue
    }
    if (!remedy) {
      thought.L2.push({ id: String(target), steps: [{ q: 'is there a prescription?', evidence: `spec.brain.mechanical[${cellName}]=none`, answer: null }], move: null, how: 'cannot-decide', why: 'no prescription for this organ; not inventing a move' })
      continue
    }
    // 2026-12-05 用户：「大脑自己都可以判决，然后再下发判断来指示命令行动」——
    // 用户命令是实时输入，直接走大脑：大脑判完直接下发，不绕中枢（中枢只管固定/统一的那些）。
    const v = dispatchCortexMove({ id: target }, 'organ_' + target, 'user:' + code, 'dispatched directly by the brain after judging')
    thought.L2.push({ id: String(target), steps: [{ q: 'is there a prescription?', evidence: `spec.brain.mechanical[${cellName}]=${remedy}`, answer: remedy }], move: remedy, how: v && v.ok ? 'rule+brain-dispatched' : 'cannot-decide', why: v && v.ok ? 'dispatched directly by the brain (real-time input does not go through the center)' : 'dispatch failed: ' + ((v && v.why) || 'unknown') })
    if (v && v.ok) thought.dispatched = (thought.dispatched || 0) + 1
    // 回写：这一圈派了什么、成没成，写进 outcomes，下一拍开头读回来。
    try {
      appendFileSync(join(MIND, 'outcomes.jsonl'), JSON.stringify({
        at: new Date().toISOString(), target, code, ok: !!(v && v.ok), why: (v && v.why) || '',
      }) + '\n', 'utf8')
    } catch { /* 写不进不阻断 */ }
  }
  try { writeFileSync(CUR, JSON.stringify({ at: new Date().toISOString(), line: lines.length }), 'utf8') } catch { /* 游标写不进不阻断 */ }
}

// 入口统一走 handleUserSay（同一个游标只能有一个消费者，旧的 handleUserInputs 不再调用）
// 2026-12-05 用户：「你用那个翻译库来翻译一下不就好了吗？然后直连大脑那个判断入口」——
// 所以翻译库（sense/locales）把话编成字段之后，直接当一条 L1 事项进判断：
// L1 写"我读到了什么"（对象/类型/状态/有没有没认出的词）；L2 只按他的处方表看能不能接；
// 接得上就派，接不上就明说读不懂。没有新增判决规则。
function handleUserSay (thought) {
  const CUR = join(MIND, 'user-cursor.json')
  let start = 0
  try { start = Number(JSON.parse(readFileSync(CUR, 'utf8')).line || 0) } catch { start = 0 }
  let lines = []
  try { lines = readFileSync(BUS, 'utf8').split(/\r?\n/).filter(Boolean) } catch { lines = [] }
  const seen = new Set()
  let handled = 0
  for (let i = start; i < lines.length && handled < 5; i++) {
    let o = null
    try { o = JSON.parse(lines[i]) } catch { continue }
    if (!o) continue
    if (o.topic !== 'sense.parsed' && o.topic !== 'sense.action') continue
    const c = Array.isArray(o.counts) ? o.counts : []
    const target = Number(c[0] || 0)
    const code = Number(c[1] || 0)
    const unmatched = Number(c[3] || 0)
    const isAction = o.topic === 'sense.action'
    const key = `${o.topic}:${target}:${code}:${unmatched}`
    if (seen.has(key)) continue
    seen.add(key)
    handled++
    thought.L1.push({
      id: target ? 'user-' + target : 'user',
      says: `user said: target=${target || '-'}${isAction ? ' action=' + code : ''}${unmatched ? ' unmatched=' + unmatched : ''}`,
      evid: o.topic + ' evid=' + String(o.evid || ''), rel: 'new', rel_to: 'user@now',
      to: String(code || 0), apply: null, persp: null,
      self: 'bound: this is the translated user utterance, not an organ fault',
      user: true,
    })
    if (!target) {
      thought.L2.push({ id: 'user', steps: [{ q: 'what did the user point at?', evidence: o.topic + ' counts[0]=0', answer: null }], move: null, how: 'cannot-decide', why_code: 'no-target' })
      continue
    }
    let cellName = ''
    try {
      const reg = JSON.parse(readFileSync(join(ROOT, 'core', 'interface', 'registry.json'), 'utf8'))
      cellName = String((((reg.cells || {})[String(target)]) || {}).id || '')
    } catch { cellName = '' }
    const remedy = REMEDY[cellName] || REMEDY[String(target)] || null
    if (!remedy) {
      thought.L2.push({ id: String(target), steps: [{ q: 'is there a prescription for this organ?', evidence: `spec.brain.mechanical[${cellName}]=none`, answer: null }], move: null, how: 'cannot-decide', why_code: 'no-prescription' })
      continue
    }
    const sent = dispatchCortexMove({ id: target }, 'organ_' + target, 'user', 'dispatched because the prescription table has this organ')
    thought.L2.push({ id: String(target), steps: [{ q: 'is there a prescription for this organ?', evidence: `spec.brain.mechanical[${cellName}]=${remedy}`, answer: remedy }], move: remedy, how: sent.ok ? 'rule+brain-dispatched' : 'cannot-decide', why_code: sent.ok ? 'dispatched' : 'dispatch-failed' })
    if (sent.ok) thought.dispatched = (thought.dispatched || 0) + 1
    try {
      appendFileSync(join(MIND, 'outcomes.jsonl'), JSON.stringify({ at: new Date().toISOString(), target, code, ok: !!sent.ok, why: sent.why || '' }) + '\n', 'utf8')
    } catch { /* 写不进不阻断 */ }
  }
  try { writeFileSync(CUR, JSON.stringify({ at: new Date().toISOString(), line: lines.length }), 'utf8') } catch { /* 游标写不进不阻断 */ }
  return handled
}

handleUserSay(thought)
// User input is part of the same thought record. Recompute these counters after
// the input membrane has been consumed so the receipt/summary/nucleus describe
// the round that actually happened, not the pre-input snapshot.
backed = thought.L1.filter((x) => !x.demoted).length
canMove = thought.L2.filter((x) => x.move && !(x.gate && x.gate.open === false)).length
thought.summary = `L1 ${thought.L1.length} (backed ${backed}) / L2 ${canMove} movable / L3 checked ${thought.L3.checked} demoted ${thought.L3.demoted.length} / dispatched ${thought.dispatched} / trend ${trend} / selected ${thought.selected ? (thought.selected.id || thought.selected.how) : 'none'} of ${allCands.length} / mem ${thought.memoryRead || 0} / focus ${thought.focus ? thought.focus.ids.length : 0}of${thought.focus ? thought.focus.of : 0} cap${thought.focus ? thought.focus.cap : 0} (${thought.focus ? thought.focus.why : '-'}) obs ${thought.observed || 0} / retry ${RETRY_LIMIT}${thought.stuck ? ` / STUCK movable=${thought.stuck.now_movable}` : ''}${thought.chronicRising ? ` / CHRONIC ${thought.chronicRising.prev}->${thought.chronicRising.now}` : ''}${thought.habitLoss ? ` / HABITLOSS ${thought.habitLoss.prev}->${thought.habitLoss.now}` : ''}${thought.generated ? ` / gen ${thought.generated}` : ''}${thought.decided ? ` / decide ${thought.decided}` : ''}${thought.executed ? ` / exec ${thought.executed}` : ''}${thought.reconcile ? ` / recon ${thought.reconcile.decided}/${thought.reconcile.handled}${thought.reconcile.escalated ? `(esc ${thought.reconcile.escalated})` : ''}` : ''}`

// 2026-11-11 用户：「"引用可追"只做了一半，看来确实得做个记忆的表」——
// 把这一轮**实际引用了哪几条记忆**单独登记成表（track/mem-cites.jsonl），一轮一行；
// 这样"这句话从哪条记忆来的"可查、可对账（引用了不存在的 seq、或一条都没引用，都能被发现）。
const citedSeqs = new Set()
for (const mv of thought.L2) for (const st of (mv.steps || [])) {
  for (const m of String(st.evidence || '').matchAll(/mem:(\d+)/g)) citedSeqs.add(m[1])
}
for (const l of thought.L1) {
  const hit = String(l.evid || '').match(/mem:(\d+)/)
  if (hit) citedSeqs.add(hit[1])
}
thought.cited = [...citedSeqs]
if (!dry) try {
  appendFileSync(join(ROOT, 'track', 'mem-cites.jsonl'), JSON.stringify({
    at: thought.at, round: thought.round, n: thought.cited.length, cited: thought.cited,
  }) + '\n', 'utf8')
  // 2026-11-11 合并：引用记录同时写一行进老件 track/读回.jsonl（"能说出判断依据"的账本），格式照它的
  if (thought.cited.length) {
    const t2 = new Date(thought.at)
    const pad = (n) => String(n).padStart(2, '0')
    const timeStr = `${t2.getFullYear()}-${pad(t2.getMonth() + 1)}-${pad(t2.getDate())} ${pad(t2.getHours())}:${pad(t2.getMinutes())}:${pad(t2.getSeconds())}`
    appendFileSync(join(ROOT, 'track', '\u8bfb\u56de.jsonl'), JSON.stringify({
      time: timeStr, layer: '\u8bb0\u5fc6', claim: `\u8f6e ${thought.round} \u5f15\u7528\u4e86 ${thought.cited.length} \u6761\u8bb0\u5fc6`,
      src: thought.cited.map((s) => `mem:${s}`).join(','), quote: '', evid: `round:${thought.round}`,
    }) + '\n', 'utf8')
  }
} catch { /* 写不进不阻断这一轮 */ }

// 数核：把这一轮压成向量，和上一轮比（delta），然后写回，交给下一轮。
const vital = (() => { try { return JSON.parse(readFileSync(join(ROOT, 'track', 'center.json'), 'utf8')).vital || {} } catch { return {} } })()
const cur = {
  at: thought.at,
  round: thought.round,
  items: thought.L1.length,
  backed,
  movable: effectiveMovable, // 传导的是"真能动几条"，不是 L2 建了几条
  demoted: thought.L3.demoted.length,
  chronic: thought.chronic || 0,
  habits: Object.keys(habits).length,
  integration: Number(vital.integration || 0),
  differentiation: Number(vital.differentiation || 0),
  // 2026-11-11：trend 必须写进数核，下一轮才读得到；否则「变坏要改动作」永远是死代码。
  trend,
}
const prior = prevNucleus && prevNucleus.cur ? prevNucleus.cur : null
const delta = prior ? Object.fromEntries(Object.keys(cur).filter((k) => typeof cur[k] === 'number').map((k) => [k, Number((cur[k] - (prior[k] || 0)).toFixed(3))])) : null
const nucleus = { at: cur.at, prev_at: prior ? prior.at : null, cur, delta }
thought.nucleus = nucleus

if (dry) {
  console.log(JSON.stringify(thought, null, 2))
} else {
  appendFileSync(LOG, JSON.stringify(thought) + '\n', 'utf8')
  writeFileSync(NUCLEUS + '.tmp', JSON.stringify(nucleus, null, 2), 'utf8')
  writeFileSync(NUCLEUS, JSON.stringify(nucleus, null, 2), 'utf8')
  writeFileSync(STATE + '.tmp', JSON.stringify({ rounds: thought.round, lastThought: thought.at, summary: thought.summary }, null, 2), 'utf8')
  writeFileSync(STATE, JSON.stringify({ rounds: thought.round, lastThought: thought.at, summary: thought.summary }, null, 2), 'utf8')
  if (plan) emit(SELF, 4, (thought.L3.demoted.length || trend === 'worsening') ? 1 : 0, thought.L1.length, `mind:${backed}/${thought.L1.length}`, { rush: 0, topic: 'mind.thought', summary: thought.summary })
  writeFileSync(HABITS, JSON.stringify(habits, null, 2), 'utf8')
  // 工作区写回：下一轮读它接着想（前额叶那格）
  writeFileSync(WORKSPACE, JSON.stringify(workspace, null, 2) + '\n', 'utf8')
  console.log(JSON.stringify({ round: thought.round, summary: thought.summary, habits: Object.keys(habits).length, delta }))
}
