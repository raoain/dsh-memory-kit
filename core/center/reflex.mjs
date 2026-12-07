// core/center/reflex.mjs -- the simple reflex center.
//
// Reads new bus signals, matches core/interface/rules.json, and spawns the target organ.
// It does NOT judge: `state` and `rush` come from the organs. It only decides
// who acts, and in what order.
//
// Design notes:
//   - No memory, no world model: only the current signal matters (Russell & Norvig, simple reflex agent).
//   - Multiple rules may fire at once; actions are sorted by rush desc, then by rule id (conflict resolution).
//   - A rule with spawn:0 means inhibition -- matching it produces no action.
//   - Its own signal (src 7) is recorded so its runs are on the bus too.
//
// usage: node core/center/reflex.mjs [--dry] [--all]

import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { emit } from '../foundation/bus.mjs'
import { matches } from '../interface/match.mjs'
import { requestSpawn } from './arbiter.mjs'

// root comes from core/root.mjs -- do not hardcode the path here
import { ROOT } from '../foundation/root.mjs'
const BUS = join(ROOT, 'track', 'bus.jsonl')
const CUR = join(ROOT, 'track', '.reflex-cursor')
const SELF = 7
// 语义编号从 spec 取，不在本地写死（2026-11-08：规则抄多遍必歪）
const SPEC = JSON.parse(readFileSync(join(ROOT, 'core', 'spec.json'), 'utf8'))
const KIND_JUDGE = Number(Object.keys(SPEC.kind).find((k) => SPEC.kind[k] === 'judge') ?? 1)
const COOLDOWN = 300000 // 5 min per rule, prevents self-trigger loops (pin -> pin)
const CD = join(ROOT, 'track', '.reflex-cooldown.json')

const reg = JSON.parse(readFileSync(join(ROOT, 'core', 'interface', 'registry.json'), 'utf8'))
const rulesFile = JSON.parse(readFileSync(join(ROOT, 'core', 'interface', 'rules.json'), 'utf8'))
const cells = reg.cells || {}
const rules = rulesFile.rules || []

const dry = process.argv.includes('--dry')
const all = process.argv.includes('--all')

// 常驻中枢（2026-11-08）：中枢必须常驻，器官可以按需。
//   --loop N  每 N 秒醒一次（默认 5）—— 这是中枢的正常形态
//   不带 --loop 只跑一次（便于测试/被外部定时器调）
function runOnce() {
  const lines = readFileSync(BUS, 'utf8').split('\n').filter(Boolean)
  // 2026-12-05 实测：游标/冷却文件被写成 NUL 或空白时，JSON.parse 直接抛异常，
// 整个 reflex 每拍都死（于是“上传了但没有人动”）。坏了就当 0 / 空表，绝不让它停摆。
let start = 0
if (!all) {
  try { start = Number(readFileSync(CUR, 'utf8').replace(/\u0000/g, '').trim() || 0) || 0 } catch { start = 0 }
}
  if (start > lines.length) start = 0

  const fired = []
  let cd = {}
try {
  const raw = existsSync(CD) ? readFileSync(CD, 'utf8').replace(/\u0000/g, '').trim() : ''
  cd = raw ? JSON.parse(raw) : {}
} catch { cd = {} }
  const nowMs = Date.now()
  for (let i = start; i < lines.length; i++) {
    let sig
    try { sig = JSON.parse(lines[i]) } catch { continue }
    if (String(sig.src) === SELF) continue

    const hits = rules
      .filter((r) => matches(SPEC, r.when, sig))
      .map((r) => ({
        rule: r.id,
        noCooldown: r.then.noCooldown === true,
        // 2026-12-05：动作信号里“要哪个器官”是信号自己带的（counts[0]），规则不写死。
        spawn: r.then.spawnFrom === 'target' ? Number((sig.counts || [])[0] || 0) : Number(r.then.spawn || 0),
        rush: Number(r.rush ?? sig.rush ?? 0),
      }))
      .sort((a, b) => b.rush - a.rush || a.rule - b.rule)

    for (const h of hits) {
      if (h.spawn === 0) { fired.push(`${sig.src}->inhibit(rule${h.rule})`); continue }
      const cell = cells[String(h.spawn)]
      if (!cell) { fired.push(`${sig.src}->unknown-cell(${h.spawn})`); continue }
      // 2026-12-05：用户下的是“动作指令”，每一句都是新的一次要求，不能被 5 分钟冷却吞掉。
      if (!h.noCooldown && nowMs - (cd[String(h.rule)] || 0) < COOLDOWN) { fired.push(`skip-cooldown(rule${h.rule})`); continue }
      cd[String(h.rule)] = nowMs
      fired.push(`${sig.src}->${h.spawn}(${cell.id}) rush=${h.rush}`)
      if (dry) continue
      // 2026-11-09 用户「统合下传信号」：下发统一走 arbiter，不再各自 spawn——
      // 两个下发者（reflex 与 brain）对同一个器官不能各叫各的，闸在 arbiter 里。
      const verdict = requestSpawn({ from: sig.src, id: cell.id, path: cell.path, reason: `rule${h.rule}`, rush: h.rush })
      if (!verdict.ok) fired.push(`held(${cell.id}:${verdict.why})`)
    }
  }

  if (!dry) { writeFileSync(CUR, String(lines.length), 'utf8'); writeFileSync(CD, JSON.stringify(cd), 'utf8') }

  // 每次醒都上报，但有东西可做才 state 0；空转记 3（不知道干了什么）
  const state = fired.length === 0 ? 3 : 0
  if (!dry) {
    const rush = Number((SPEC.map?.state_to_rush || { 0: 0, 1: 1, 2: 2, 3: 1 })[String(state)] ?? 1)
    emit(SELF, KIND_JUDGE, state, fired.length, `reflex:${start}->${lines.length}`, { rush })
  }
  return { scanned: lines.length - start, fired: fired.length, dry, detail: fired.slice(0, 10) }
}

const loopIdx = process.argv.indexOf('--loop')
if (loopIdx >= 0) {
  const sec = Number(process.argv[loopIdx + 1]) || 5
  process.stdout.write(`center: loop every ${sec}s (pid ${process.pid})\n`)
  const tick = () => { try { runOnce() } catch (e) { process.stderr.write(`center tick failed: ${e.message}\n`) } }
  tick()
  setInterval(tick, sec * 1000)
} else {
  console.log(JSON.stringify(runOnce()))
}
