// system/ext/receptor/text/server.mjs -- 文字入口（客户端 → 端口 → 环）。
//
// 2026-12-05 用户：「怎么建一个服务呢？就是一个客户端来直接由端口由我直接输入到他那边」。
// 只做一件事：把客户端发来的一段文字，原样交给 sense.mjs（＝走翻译库编码成信号），然后返回它写出的信号行。
// 不判断、不解释、不改写——判断在后头的环里。
//
// 听 127.0.0.1（只有本机能连，不对外开）。用法：node system/ext/receptor/text/server.mjs [--port 7318]

import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { load } from '../../../../core/translation/locales.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..', '..', '..', '..')
const SENSE = join(ROOT, 'core', 'body', 'sense', 'sense.mjs')
const PORT = Number(process.argv[process.argv.indexOf('--port') + 1]) || 7318
const NODE = process.execPath

function runSense (text) {
  return new Promise((resolve) => {
    const p = spawn(NODE, [SENSE, '--text', text, '--from', 'user'], { cwd: ROOT })
    let out = ''
    let err = ''
    p.stdout.on('data', (d) => { out += d })
    p.stderr.on('data', (d) => { err += d })
    p.on('exit', (code) => resolve({ code, out, err }))
  })
}

const page = () => readFileSync(join(HERE, 'index.html'), 'utf8')

// 收完之后，用同一个翻译库把这条信号翻回人话（sentence()），返回给客户端显示。
// 2026-12-05 用户：「把它输入转换成我能看懂的」——所以这个服务既要收，也要回一句人话。
function busLines () {
  try { return readFileSync(join(ROOT, 'track', 'bus.jsonl'), 'utf8').trim().split(/\r?\n/) } catch { return [] }
}

// 2026-12-05 用户：「有结构的，你做出了个纯翻译，没接入到判断」——
// 所以收完这一句，立刻让大脑跑一轮（不等 30 分钟的 sweep），并把判决结果一起回给客户端。
function runMind () {
  return new Promise((resolve) => {
    const p = spawn(NODE, [join(ROOT, 'core', 'brain', 'mind.mjs')], { cwd: ROOT })
    let out = ''
    p.stdout.on('data', (d) => { out += d })
    p.on('exit', () => {
      // 读 mind 最新一轮，取出跟用户输入有关的那几条 L2
      let round = null
      try {
        const day = new Date().toISOString().slice(0, 10)
        const lines = readFileSync(join(ROOT, 'track', 'mind', day + '.jsonl'), 'utf8').trim().split(/\r?\n/)
        const last = JSON.parse(lines[lines.length - 1])
        round = last
      } catch { round = null }
      resolve(round)
    })
  })
}

function humanReadable (fromIdx) {
  // 读总线上刚写下的那条 sense.parsed，用同一个翻译库的词把人读懂的部分说出来。
  // 2026-12-05 用户：「把它输入转换成我能看懂的」——所以这里不打印原始字段，只给一句话。
  return new Promise((resolve) => {
    let line = ''
    let act = null
    try {
      const rows = busLines()
      for (let i = rows.length - 1; i >= fromIdx; i--) {
        try {
          const o = JSON.parse(rows[i])
          if (o && o.topic === 'sense.action' && !act) act = o
          if (o && o.topic === 'sense.parsed' && !line) line = o
        } catch { /* skip */ }
      }
    } catch { /* no bus */ }

    // 动作优先：这句话是“要干什么”，回执就说“你想让谁做什么”。
    if (act) {
      const c = Array.isArray(act.counts) ? act.counts : []
      const target = c[0] ?? 0
      const code = c[1] ?? 0
      const L0 = load('zh')
      const codeName = Object.entries(L0.action_codes || {}).find(([, v]) => Number(v) === Number(code))
      const cnWord = Object.entries(L0.action_words || {}).find(([, v]) => codeName && v === codeName[0])
      const name = cnWord ? [cnWord[0]] : codeName
      const who = target ? (L0.src[String(target)] || (L0.unknownSrc + target)) : '哪个对象没说'
      resolve(`你想让「${who}」做「${name ? name[0] : '动作' + code}」。`)
      return
    }
    // 这次请求没有解析出任何字段：如实说没对上，不拿上一句的结果冒充
    if (!line) { resolve('这句话里没有词表能对上的东西（没猜）。'); return }
    const c = Array.isArray(line.counts) ? line.counts : []
    const [src, kind, state, unmatched] = [c[0] ?? 0, c[1] ?? -1, c[2] ?? -1, c[3] ?? 0]
    const L = load('zh')
    const parts = []
    parts.push(src ? `你说的是「${L.src[String(src)] || (L.unknownSrc + src)}」` : '没认出说的是哪个对象')
    if (kind >= 0) parts.push(`类型是「${L.kind[String(kind)] || '未知'}」`)
    if (state >= 0) parts.push(`状态是「${L.state[String(state)] || L.unknownState}」`)
    if (unmatched > 0) parts.push(`有 ${unmatched} 个词不在词表里（没猜）`)
    resolve(parts.join('，') + '。')
  })
}

// 2026-12-05：对“用户这句话”的判断（不是器官清单）。两个入口共用。
function buildJudgment (before, thought) {
  try {
    let target = 0
    let actionCode = 0
    const rows = busLines()
    for (let i = rows.length - 1; i >= before; i--) {
      try {
        const o = JSON.parse(rows[i])
        if (o && o.topic === 'sense.action') {
          const c = Array.isArray(o.counts) ? o.counts : []
          target = Number(c[0] || 0)
          actionCode = Number(c[1] || 0)
          break
        }
      } catch { /* skip */ }
    }
    if (!target) return null
    if (!thought) return '判断：大脑这轮没有写出判决（mind 没跑起来）。'
    const L0 = load('zh')
    const who = L0.src[String(target)] || (L0.unknownSrc + target)
    const act = Object.entries(L0.action_codes || {}).find(([, v]) => Number(v) === Number(actionCode))
    const cn = Object.entries(L0.action_words || {}).find(([, v]) => act && v === act[0])
    const actCn = cn ? cn[0] : ('动作' + actionCode)
    const row = (thought.L2 || []).find((x) => String(x.id) === String(target))
    const ok = row && String(row.how || '').includes('brain-dispatched')
    // 2026-12-05 用户：「再把它的输出电信号转换成我能听懂的话就行了」——
    // 所以这一句也查翻译库（词表里有 judgment 各档），不在服务里拼判断。
    const J = L0.judgment || {}
    const head = `${J.dispatched && ok ? '你说的「' + who + '」要「' + actCn + '」：' + J.dispatched : '你说的「' + who + '」要「' + actCn + '」：' + (J.held || '没接')}`
    const tail = row && row.name ? '' : ''
    return head + '。' + tail
  } catch { return null }
}

const server = createServer(async (req, res) => {
  if (req.method === 'GET' && (req.url === '/' || req.url.startsWith('/index'))) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(page())
    return
  }
  if (req.method === 'POST' && req.url === '/say') {
    let body = ''
    for await (const chunk of req) body += chunk
    let text = ''
    try { text = String(JSON.parse(body || '{}').text || '') } catch { /* 空请求 */ }
    if (!text.trim()) {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: false, why: 'empty text' }))
      return
    }
    const before = busLines().length
    const r = await runSense(text)
    const say = await humanReadable(before)
    const thought = await runMind()
    const verdict = thought ? {
      round: thought.round,
      dispatched: thought.dispatched || 0,
      l2: (thought.L2 || []).map((x) => ({ id: x.id, how: x.how, why: x.why, move: x.move })),
    } : null

    const judgment = buildJudgment(before, thought)
    res.writeHead(r.code === 0 ? 200 : 500, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: r.code === 0, text, say, judgment, verdict, sense: r.out.trim().split('\n'), err: r.err.trim() || null }))
    return
  }
  // 浏览器地址栏也能直接试：GET /say?text=器官7%20警告
  if (req.method === 'GET' && req.url.startsWith('/say')) {
    const u = new URL(req.url, 'http://127.0.0.1')
    const text = String(u.searchParams.get('text') || '')
    if (!text.trim()) {
      res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('用法：/say?text=一句话')
      return
    }
    const before = busLines().length
    const r = await runSense(text)
    const say = await humanReadable(before)
    const thought = await runMind()
    const verdict = thought ? {
      round: thought.round,
      dispatched: thought.dispatched || 0,
      l2: (thought.L2 || []).map((x) => ({ id: x.id, how: x.how, why: x.why, move: x.move })),
    } : null
    const judgment = buildJudgment(before, thought)
    res.writeHead(r.code === 0 ? 200 : 500, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: r.code === 0, text, say, judgment, verdict, sense: r.out.trim().split('\n'), err: r.err.trim() || null }))
    return
  }
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
  res.end('not found: GET / or POST /say')
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`text-input: http://127.0.0.1:${PORT}  (POST /say {"text":"..."})`)
})
