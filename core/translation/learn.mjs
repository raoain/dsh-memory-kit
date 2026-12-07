// core/learn.mjs -- the "learn a word" step of the ring (write-back into the lexicon).
// 2026-12-05 用户：「要把“学词”这一步接上，就是写回嘛」。
// Reads track/locales/unmatched.jsonl (written by sense), groups by word, and when the same word
// appears in >=3 utterances that were resolved to the same src, proposes alias[word] = "src=N".
// It never edits zh.json: proposals land in track/locales/proposals.jsonl with status "proposed";
// a person flips one to "confirmed" and locales.load() starts using it.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from '../foundation/root.mjs'

const SRC = join(ROOT, 'track', 'locales', 'unmatched.jsonl')
const OUT = join(ROOT, 'track', 'locales', 'proposals.jsonl')
const ZH = join(ROOT, 'track', 'locales', 'zh.json')
const MIN = Number(process.env.COO_LEARN_MIN || 3)

if (!existsSync(SRC)) { console.log(JSON.stringify({ learned: 0, why: 'no unmatched.jsonl yet' })); process.exit(0) }
const rows = readFileSync(SRC, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)

const byWord = new Map()
for (const r of rows) {
  for (const w of (r.unmatched || [])) {
    if (!w || String(w).length < 2) continue
    const k = String(w)
    if (!byWord.has(k)) byWord.set(k, { word: k, srcs: new Map(), examples: [] })
    const it = byWord.get(k)
    if (r.src) it.srcs.set(r.src, (it.srcs.get(r.src) || 0) + 1)
    if (it.examples.length < 3) it.examples.push(String(r.text || '').slice(0, 40))
  }
}
let alias = {}
try { alias = JSON.parse(readFileSync(ZH, 'utf8')).alias || {} } catch { alias = {} }

const proposals = []
for (const it of byWord.values()) {
  const total = [...it.srcs.values()].reduce((a, b) => a + b, 0)
  if (total < MIN) continue
  let best = null
  for (const [src, n] of it.srcs) if (!best || n > best.n) best = { src, n }
  if (!best || best.n * 2 < total) continue           // 要么一致，要么不提
  if (alias[it.word]) continue                        // 表里已有，不算新词
  proposals.push({ at: new Date().toISOString(), word: it.word, target: 'src=' + best.src, support: best.n, total, examples: it.examples, status: 'proposed' })
}
mkdirSync(join(ROOT, 'track', 'locales'), { recursive: true })
writeFileSync(OUT, proposals.map((p) => JSON.stringify(p)).join('\n') + (proposals.length ? '\n' : ''), 'utf8')
console.log(JSON.stringify({ learned: proposals.length, words: proposals.map((p) => p.word + '->' + p.target) }))
