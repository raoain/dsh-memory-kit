// core/locales.mjs -- the one translation library, used both ways (2026-12-05 用户定)。
//
// 一份词表，两个方向：
//   正向（内→外，嘴）：sentence(record, L)  把一行 SIG 的字段翻成人话
//   反向（外→内，耳）：lookup(text, L)     把一段人话对回 {src,kind,state,rush} 的字段值
// 耳朵和嘴用同一个库，只是查表方向不同；不许设备驱动各写一套字段名。
//
// 词表是数据：track/locales/<lang>.json。加一门语言＝加一个文件，不改代码。

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from '../foundation/root.mjs'

const CACHE = new Map()

export function load(lang = 'zh') {
  if (CACHE.has(lang)) return CACHE.get(lang)
  const L = JSON.parse(readFileSync(join(ROOT, 'track', 'locales', lang + '.json'), 'utf8'))
  // 2026-12-05 学词写回：人确认过的提议（status=confirmed）并进 alias——表是从使用里长出来的。
  try {
    const pp = join(ROOT, 'track', 'locales', 'proposals.jsonl')
    for (const line of readFileSync(pp, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue
      const o = JSON.parse(line)
      if (o && o.status === 'confirmed' && o.word && o.target) L.alias[o.word] = String(o.target)
    }
  } catch { /* 还没有提议表就照旧 */ }
  // 反向索引：中文词 -> 数字码（由同一份词表推出来，不另写一张表）
  const rev = (obj) => {
    const m = new Map()
    for (const [k, v] of Object.entries(obj || {})) {
      if (typeof v === 'string' && v) m.set(v, Number(k))
      else if (v && typeof v === 'object' && v.text) m.set(String(v.text), Number(k))
    }
    return m
  }
  L._rev = { src: rev(L.src), kind: rev(L.kind), state: rev(L.state), rush: rev(L.rush) }
  CACHE.set(lang, L)
  return L
}

export function sentence(r, L = load('zh')) {
  const out = []
  out.push(L.src[String(r.src)] || (L.unknownSrc + r.src))
  if (L.kind[String(r.kind)]) out.push(L.kind[String(r.kind)])
  out.push(L.state[String(r.state)] || L.unknownState)
  if (r.rush !== undefined) out.push((L.rushPrefix || 'rush') + r.rush)
  const ev = String(r.evid || '')
  const m = ev.match(/^verify:(\d+)\/(\d+)\/(\d+)\/(\d+)$/)
  if (m) out.push(L.counts.replace('{N0}', m[1]).replace('{N1}', m[2]).replace('{N2}', m[3]).replace('{N3}', m[4]))
  else if (ev) out.push(ev)
  if (Array.isArray(r.counts)) out.push(L.countsRaw.replace('{V}', r.counts.join('/')))
  return out.filter(Boolean).join(' / ')
}

// 反向：把外部说的一段话对回字段值。对不上就是 null，由调用方决定报错还是降级（不许瞎猜）。
export function lookup(text, L = load('zh')) {
  const t = String(text == null ? '' : text).trim()
  const out = { src: null, kind: null, state: null, rush: null }
  if (!t) return out
  for (const field of ['src', 'kind', 'state', 'rush']) {
    if (L._rev[field].has(t)) { out[field] = L._rev[field].get(t); continue }
    // 前缀命中（如“器官7”结尾带值；“警告/严重”等词带方向）
    for (const [word, num] of L._rev[field]) {
      if (t.includes(word)) { out[field] = num; break }
    }
  }
  // 中文句子常常没有空格（“把留痕重启”），整句当一个 token 就永远 exact 不上。
  // 所以最后补一遍“包含匹配”：字段还空着，就在反表里找句子里出现的最长词（>=2 字）。
  for (const [field, rev] of Object.entries(L._rev)) {
    if (out[field] !== null) continue
    let best = ''
    let bestNum = null
    for (const [word, num] of rev) {
      if (String(word).length < 2) continue
      if (!t.includes(String(word))) continue
      if (String(word).length > best.length) { best = String(word); bestNum = num }
    }
    if (bestNum !== null) out[field] = bestNum
  }
  // 词表里没有的编号靠 unknownSrc/unknownState 兜底：如“器官7”=unknownSrc+7、“状态9”=unknownState？
  if (out.src === null && L.unknownSrc && t.includes(L.unknownSrc)) {
    const m = t.match(new RegExp(L.unknownSrc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*(\\d+)'))
    if (m) out.src = Number(m[1])
  }
  return out
}

// ── 纯编解码（2026-12-05 用户：翻译只是工具，跟翻译器一样）────────────────────────
// encode: 外部文字 -> 字段码。**只查表，不推理、不猜**：词表里没有的词原样返回在 unmatched 里，
//         由调用方决定是报错还是丢掉；绝不把它"理解"成某个意思。
// decode: 字段码 -> 文字。就是 sentence() 的别名，保证两个方向共用同一份词表。
export function encode(text, L = load('zh')) {
  const t = String(text == null ? '' : text).trim()
  const out = { src: null, kind: null, state: null, rush: null, action: null, action_code: null, unmatched: [] }
  if (!t) return out
  // alias 段：口语/同义说法先对上（“系统坏了”“大脑出问题”这种），先于逐词查表。
  // 只做包含匹配，匹配到哪个字段就填哪个；同字段已被前面填过就不覆盖。
  for (const [phrase, spec] of Object.entries(L.alias || {})) {
    if (!t.includes(phrase)) continue
    const m = String(spec).match(/^(src|kind|state|rush)=(\d+)$/)
    if (m && out[m[1]] === null) out[m[1]] = Number(m[2])
  }
  // 动作层（2026-12-05 用户：要认“要干什么”，同样只查表）：
  // 句子里出现动词表里的词 -> 记 action + action_code；不出现就是 null，不猜。
  for (const [word, act] of Object.entries(L.action_words || {})) {
    if (!t.includes(word)) continue
    // 同一个词也是器官名（如“备份”＝器官 5）时，优先当对象：对象要能指得出来，
    // 动作由句子里真正的动词给（“把备份跑一下”＝对象 5、动作 run）。
    if (out.src === null && L._rev.src.has(word)) { out.src = L._rev.src.get(word); continue }
    if (out.action === null) {
      out.action = act
      out.action_code = (L.action_codes || {})[act] ?? null
    }
  }
  const parts = t.split(/[\s,，。；;:：!！?？/|]+/).filter(Boolean)
  for (const p of parts) {
    let hit = false
    for (const field of ['src', 'kind', 'state', 'rush']) {
      if (out[field] !== null) continue
      if (L._rev[field].has(p)) { out[field] = L._rev[field].get(p); hit = true; break }
    }
    if (!hit) {
      // 只有“器官”前缀这种编号写法允许补；其余一律进 unmatched，不猜。
      if (out.src === null && L.unknownSrc && p.startsWith(L.unknownSrc)) {
        const m = p.slice(L.unknownSrc.length).match(/^\d+$/)
        if (m) { out.src = Number(m[0]); hit = true }
      }
    }
    if (!hit) {
      const covered = Object.keys(L.alias || {}).some((k) => t.includes(k) && p.includes(k)) || Object.keys(L.action_words || {}).some((k) => p.includes(k))
      if (!covered) out.unmatched.push(p)
    }
  }
  // 中文句子常常没有空格（“把留痕重启”），整句当一个 token 就永远 exact 不上。
  // 最后补一遍“包含匹配”：字段还空着，就在反表里找句子里出现的最长词（>=2 字）。
  for (const [field, rev] of Object.entries(L._rev)) {
    if (out[field] !== null) continue
    let best = ''
    let bestNum = null
    for (const [word, num] of rev) {
      if (String(word).length < 2) continue
      if (!t.includes(String(word))) continue
      if (String(word).length > best.length) { best = String(word); bestNum = num }
    }
    if (bestNum !== null) out[field] = bestNum
  }
  return out
}

export const decode = sentence
