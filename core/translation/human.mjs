// core/human.mjs -- language converter. Keeps the raw JSON, appends one localized line.
//
// The bus stays ASCII-only; localized text is produced here at display time and never written back.
// Language is data: track/locales/<lang>.json -- add a file to add a language, no code change.
//
// usage: node core/human.mjs [n] [--lang zh|en]   (default n=1 latest, lang=zh)

import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

// root comes from core/root.mjs -- do not hardcode the path here
import { ROOT } from '../foundation/root.mjs'
// 2026-12-05：翻译库只有一份（core/locales.mjs），耳朵（反向查）和嘴（正向查）都用它。
import { load, sentence } from './locales.mjs'
const BUS = join(ROOT, 'track', 'bus.jsonl')

const argv = process.argv.slice(2)
const li = argv.indexOf('--lang')
const lang = li >= 0 ? argv[li + 1] : 'zh'
const nArg = argv.find((a, i) => !a.startsWith('--') && i !== li + 1)
const n = Number(nArg) || 1

const L = load(lang)

if (!existsSync(BUS)) { console.error(L.noBus); process.exit(2) }
const lines = readFileSync(BUS, 'utf8').split('\n').filter(Boolean).slice(-n)
if (lines.length === 0) { console.error(L.emptyBus); process.exit(2) }
for (const l of lines) {
  let r
  try { r = JSON.parse(l) } catch { console.log(l + '   <- ' + L.parseFail); continue }
  console.log(JSON.stringify(r) + '   <- ' + sentence(r, L))
}
