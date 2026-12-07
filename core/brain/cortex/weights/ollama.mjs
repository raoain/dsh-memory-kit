// core/brain/cortex/weights/ollama.mjs -- swappable weight engine for the internal cortex.
// Contract: export async function run(prompt) -> string (model text).
// The only file that knows a vendor; the ring and cortex contract never do.
// Uses the local HTTP API (not `ollama run`). The default is a bounded
// medium-organism profile so the small weight can answer within the ring's rhythm.
const MODEL = process.env.COO_CORTEX_MODEL || 'qwen3.5:4b'
const URL = process.env.COO_OLLAMA_URL || 'http://127.0.0.1:11434'
// Give the small local model enough room to inspect the bounded ring snapshot
// and finish a structured candidate response.  Keep both knobs overridable so
// a weaker machine can lower them without changing the ring or its contract.
const NUM = Number(process.env.COO_CORTEX_TOKENS || 256)
const CTX = Number(process.env.COO_CORTEX_CONTEXT || 4096)
const THINK = String(process.env.COO_CORTEX_THINK ?? 'false').toLowerCase() !== 'false'

export async function run(prompt) {
  const body = JSON.stringify({
    model: MODEL,
    prompt,
    stream: false,
    think: THINK,
    options: { num_ctx: CTX, num_predict: NUM, temperature: 0.2, top_p: 0.9 },
  })
  const r = await fetch(URL + '/api/generate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    signal: AbortSignal.timeout(300000),
  })
  if (!r.ok) throw new Error('http ' + r.status)
  const j = await r.json()
  if (j.error) throw new Error(String(j.error))
  return String(j.response || j.thinking || '')
}
