// sense.mjs -- organ 11 (sense-hub): the way outside text gets in.
// Contract only: one input in, one signal out. Nothing is interpreted here.
//
// usage: node core/body/sense/sense.mjs --text "..."        (inline text)
//        node core/body/sense/sense.mjs --file <path>       (read a file)
//        node core/body/sense/sense.mjs --stdin             (pipe)
//        add --from user|file|web|self             (who said it; default = the source)
//
// What it does: append the raw text to track/in-raw.jsonl (never rewritten), then emit one
// signal src=11 kind=4 value=byte length evid=sense:<source>. Interpretation belongs to the
// thinking layer, not here.
import { readFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from '../../foundation/root.mjs'
import { tokens } from '../../memory/memsearch.mjs'
import { emit } from '../../foundation/bus.mjs'
// 2026-12-05 用户：文字（打的或语音转的）走同一个翻译库，变成系统自己的信号。
import { load, encode } from '../../translation/locales.mjs'

const arg = (name) => {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

let text = ''
let source = 'unknown'
if (process.argv.includes('--stdin')) {
  text = readFileSync(0, 'utf8')
  source = 'stdin'
} else if (arg('--text') !== undefined) {
  text = String(arg('--text'))
  source = 'text'
} else if (arg('--file') !== undefined) {
  const p = String(arg('--file'))
  text = readFileSync(p, 'utf8')
  source = 'file'
} else {
  console.error('usage: node core/body/sense/sense.mjs --text "..." | --file <path> | --stdin')
  process.exit(2)
}

const speaker = String(arg('--from') || source || 'unknown')  // who said it
const rawDir = join(ROOT, 'track')
if (!existsSync(rawDir)) mkdirSync(rawDir, { recursive: true })
const RAW = join(rawDir, 'in-raw.jsonl')
// 2011-11-11 transducer: text -> numbers (see spec.records.in_raw_jsonl and bus counts)
// 先人两条路：①模型打标（embedding/LLM importance）= 外挂算力；②纯统计 = 不依赖模型。这里先用②。
const toks = tokens(text)
const uniq = new Set(toks).size
const histToks = new Set()
try {
  for (const line of readFileSync(RAW, 'utf8').trim().split(/\r?\n/)) {
    if (!line) continue
    let r; try { r = JSON.parse(line) } catch { continue }
    if (typeof r.text === 'string') for (const k of tokens(r.text)) histToks.add(k)
  }
} catch { /* first input ever */ }
const fresh = toks.filter((k) => !histToks.has(k)).length
const novelty = toks.length ? Math.round((fresh / toks.length) * 100) : 0
const counts = [Buffer.byteLength(text, 'utf8'), toks.length, uniq, novelty]
const rec = { at: new Date().toISOString(), source, speaker, bytes: counts[0], words: toks.length, uniq, novelty_pct: novelty, text }
appendFileSync(RAW, JSON.stringify(rec) + '\n', 'utf8')
// topic is part of the standard (spec.signal.topic.allowed): it names WHAT KIND of event this is,
// and only a topic lets a rule decide who reacts. Without it the input lands on the bus untouched.
emit(11, 4, 0, counts[0], `sense:${source}/from:${speaker}/words:${toks.length}/new:${novelty}pct`, { rush: 0, counts, topic: 'sense.text' })
// 同一条输入，再用同一个翻译库编码成字段码：kind/state 带的是"这句话说的是什么"，
// evid 指出它指向哪个器官。词表里没有的词只进 unmatched，不猜。
try {
  const L = load('zh')
  const f = encode(text, L)
    // 动作层：这句话是“要干什么”，不是“怎么了”。在同一份词表里查动词，命中就发 kind=3。
    if (f.action) {
      emit(11, 3, 0, f.action_code ?? 0, `sense:action/${f.action}/target:${f.src ?? '-'}`, { rush: 0, counts: [f.src ?? 0, f.action_code ?? 0, 0, f.unmatched.length], topic: 'sense.action' })
    }
  if (f.src !== null || f.kind !== null || f.state !== null) {
    // state 不能借用：那是“感知器官 11 自己”的状态，不能替它说“器官 7 有警告”。
      // 2026-12-05 用户：「要把“学词”这一步接上，就是写回嘛」——
  // 没认出的词连同这句被认成什么一起写回，供 learn 提出词条（不在这里猜）。
  if (f.unmatched && f.unmatched.length) {
    try {
      appendFileSync(join(ROOT, 'track', 'locales', 'unmatched.jsonl'), JSON.stringify({
        at: new Date().toISOString(), text, unmatched: f.unmatched,
        src: f.src ?? null, kind: f.kind ?? null, state: f.state ?? null, action: f.action || null,
      }) + '\n', 'utf8')
    } catch { /* 写不进不阻断 */ }
  }
// 所以字段走 value + counts：value=指向的器官，counts=[src,kind,state,unmatched数]。
    emit(11, 4, 0, f.src ?? 0, `sense:parsed/unmatched:${f.unmatched.length}`, { rush: 0, counts: [f.src ?? 0, f.kind ?? -1, f.state ?? -1, f.unmatched.length], topic: 'sense.parsed' })
  }
} catch { /* 翻译库不可用时不阻断输入 */ }

console.log(`sense: ${counts[0]} bytes from ${source} (speaker ${speaker}, words ${toks.length}, new ${novelty}%)`)
console.log(`SIG {"state":0,"counts":[${rec.bytes},1]}`)
