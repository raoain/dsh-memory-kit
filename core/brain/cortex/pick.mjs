// core/brain/cortex/pick.mjs -- let the weights (the local model) choose among candidate moves.
// Why: 2026-12-05 用户：「我们下的小模型来当权重，不就是干这个的吗……自己选个做法，然后去执行，
// 执行没有去，然后再改，然后遇到好的，就回写成为习惯」。
// So the model is not a talker here: it is the part that picks between moves when the table and
// the precedent disagree. Input: JSON on argv[2]/stdin {id, kind, state, options:[{move,why}]}.
// Output: one line "MOVE | reason" (ASCII moves only). Unknown answer -> "NONE | ..." and the
// caller keeps its "cannot decide" instead of inventing something.
import { readFileSync } from 'node:fs'
import { run } from './weights/ollama.mjs'

const raw = process.argv[2] ? readFileSync(process.argv[2], 'utf8') : readFileSync(0, 'utf8')
let req = null
try { req = JSON.parse(raw) } catch { console.log('NONE | bad request json'); process.exit(0) }

const moves = (req.options || []).map((o) => `- ${o.move}: ${o.why || ''}`).join('\n')
const prompt = [
  'You are the weights of a judgment loop. Pick exactly ONE move from the list.',
  `Organ: ${req.id}  kind: ${req.kind}  state: ${req.state}`,
  'Moves:',
  moves,
  'Answer with one line only: MOVE | one short reason. MOVE must be one of the listed move names.',
].join('\n')

try {
  const out = String(await run(prompt)).trim()
  const line = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() || ''
  const m = line.match(/^([A-Za-z0-9_\-]+)\s*\|\s*(.+)$/)
  const allowed = new Set((req.options || []).map((o) => String(o.move)))
  if (m && allowed.has(m[1])) console.log(`${m[1]} | ${m[2].slice(0, 160)}`)
  else {
    // 模型常不按「MOVE | 理由」回（实测回的是「MOVE rerun-consolidate: ...」「Reason: ...」），
    // 所以第二道：行首 MOVE 后跟候选名就采纳；第三道：正文里只提到一条候选就采纳。
    const m2 = line.match(/^MOVE\s+([A-Za-z0-9_\-]+)\s*[:|]?\s*(.*)$/i)
    const hit = [...allowed].filter((a) => line.includes(a))
    if (m2 && allowed.has(m2[1])) console.log(`${m2[1]} | ${(m2[2] || '').slice(0, 160)}`)
    else if (hit.length === 1) console.log(`${hit[0]} | ${line.slice(0, 160)}`)
    else console.log(`NONE | model said: ${line.slice(0, 120)}`)
  }
} catch (e) {
  console.log(`NONE | weights unavailable: ${String(e && e.message || e).slice(0, 120)}`)
}
