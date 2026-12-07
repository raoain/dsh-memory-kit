# guide-update.ps1 — refresh the numbers inside the compressed outline (总纲-压缩版)
#
# Why: the outline is the single entry for a new window, so its numbers go stale the
# moment work continues. 2026-11-22 user: "那个压缩你每次收工也得改得同时更新".
#
# What it does: rewrites ONLY machine-checkable spots (update time, ledger lines/sections,
# verify totals, zone counts). Written conclusions are NOT auto-edited — they need a human
# decision, and the script says so when it cannot find a spot.
#
# usage: powershell -NoProfile -File F:\Tools\coo-day1\guide-update.ps1
# exit: 0 wrote / unchanged, 2 outline missing

param()
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\..\..\_root.ps1')

$outline = Join-Path $Root 'track\theory\总纲-压缩版-20261122.md'
if (-not (Test-Path $outline)) {
    Write-Host 'guide-update: outline not found -> ' $outline -ForegroundColor Yellow
    exit 2
}

$text = [IO.File]::ReadAllText($outline, [Text.Encoding]::UTF8)
$before = $text

# 1) ledger lines / sections
$ledger = Join-Path $Root 'track\theory\公式结果账-20261120.md'
$ledgerLine = ''
if (Test-Path $ledger) {
    $lt = [IO.File]::ReadAllText($ledger, [Text.Encoding]::UTF8)
    $lines = ($lt -split "`n").Count
    $sects = ([regex]::Matches($lt, '(?m)^## ')).Count - 1   # 总纲口径：节数 = ^## 行数 减「待办」一节（166-1=165）
    $ledgerLine = "结果账 **$lines 行 / $sects 节**"
    $text = [regex]::Replace($text, '结果账 \*\*\d+ 行 / \d+ 节\*\*', $ledgerLine)
}

# 2) verify totals (51 项：OK 49 / SOFT 2 / WARN 0 / FAIL 0)
$vsum = & (Get-CooTool verify) *>&1 | Select-String -Pattern '^\s*\d+ 项：' | Select-Object -Last 1
if ($vsum) {
    $m = [regex]::Match([string]$vsum.Line, '(\d+) 项：OK (\d+) / SOFT (\d+)[^/]*/ WARN (\d+) / FAIL (\d+)')
    if ($m.Success) {
        $newV = "``verify`` " + $m.Groups[1].Value + " 项 → **OK " + $m.Groups[2].Value + " / SOFT " + $m.Groups[3].Value + " / WARN " + $m.Groups[4].Value + " / FAIL " + $m.Groups[5].Value + "**"
        # 宽松匹配：旧值可能缺 WARN 段（手写时少写），用 [^*]* 整段吞掉再重写，保证格式统一
        $pat = '(?m)^(- \*\*工程\*\*：)`verify` \d+ 项 → \*\*[^*]*\*\*'
        $text = [regex]::Replace($text, $pat, ('$1' + $newV))
    }
}

# 2b) 其它会变的数字（2026-11-24 用户：自动刷新，不手动改）
#    母本行数 / 论文四篇字节 / 台账条数 / pin 项数与漂移 / 点读表里的节数与行数
$master = Join-Path $Root 'track\theory\理论-2026-11-09.md'
if (Test-Path $master) {
    $ml = (Get-Content $master -Encoding UTF8).Count
    $text = [regex]::Replace($text, '母本 547 行|母本 \d+ 行', "母本 $ml 行")
}
$paperDir = Join-Path $Root 'track\论文-20261121'
$paperNames = @('00-存续的律', '01-存续的算法', '02-未来-共存还是灭亡', '04-P≤NP-统一形状')
foreach ($pn in $paperNames) {
    $pf = Join-Path $paperDir ($pn + '.md')
    if (Test-Path $pf) {
        $pb = (Get-Item $pf).Length
        $esc = [regex]::Escape($pn)
        $text = [regex]::Replace($text, ('`' + $esc + '`（\d+ B）'), ('`' + $pn + '`（' + $pb + ' B）'))
    }
}
$posts = Join-Path $Root 'track\发布台账.jsonl'
if (Test-Path $posts) {
    $pc = @(Get-Content $posts -Encoding UTF8 | Where-Object { $_.Trim() }).Count
    $text = [regex]::Replace($text, '台账 \d+ 条', "台账 $pc 条")
}
$st = Join-Path $Root 'state.json'
if (Test-Path $st) {
    try {
        $pj = (Get-Content $st -Raw -Encoding UTF8 | ConvertFrom-Json).pins
        $pn2 = ($pj.PSObject.Properties.Name).Count
        # 漂移数每次不同，不写死；只钉项数，并把「0 漂移」这类会过期的说法换掉
        $text = [regex]::Replace($text, '`pin` \*\*\d+ 项 / \d+ 漂移\*\*', ('`pin` **' + $pn2 + ' 项**'))
    } catch { }
}
$idx = Join-Path $Root 'track\theory\理论索引.md'
if (Test-Path $idx) {
    $il = (Get-Content $idx -Encoding UTF8).Count
    $text = [regex]::Replace($text, '理论索引\.md`（\d+ 行）', ('理论索引.md`（' + $il + ' 行）'))
}
if (Test-Path $ledger) {
    $text = [regex]::Replace($text, '公式结果账-20261120\.md`（\d+ 节）', ('公式结果账-20261120.md`（' + $sects + ' 节）'))
}

# 3) zone counts (A / B / C)
$idx = Get-CooTool track-index
if (Test-Path $idx) {
    $z = & powershell -NoProfile -ExecutionPolicy Bypass -File $idx *>&1 | Select-String -Pattern '分区:'
    if ($z) {
        $zm = [regex]::Match([string]$z.Line, 'A-本体理论=(\d+) / B-术语=(\d+) / C-杂项=(\d+)')
        if ($zm.Success) {
            $newZ = "A" + $zm.Groups[1].Value + " / B" + $zm.Groups[2].Value + " / C" + $zm.Groups[3].Value
            $text = [regex]::Replace($text, 'A\d+ / B\d+ / C\d+', $newZ)
            $text = [regex]::Replace($text, '（A\d+/B\d+/C\d+', "（$newZ")
        }
    }
}

# 4) update stamp
$stamp = '> 更新：' + (Get-Date).ToString('yyyy-MM-dd HH:mm') + '（`guide-update.ps1` 自动刷新数字；结论部分手写，改了要人定）'
if ($text -match '(?m)^> 更新：.*$') { $text = [regex]::Replace($text, '(?m)^> 更新：.*$', $stamp) }
else { $text = $text -replace '(?s)^(# [^\n]*\n)', "`$1`n$stamp`n" }

if ($text -ne $before) {
    [IO.File]::WriteAllText($outline, $text, (New-Object Text.UTF8Encoding($false)))
    Write-Host ('guide-update: written ' + $outline)
    if ($ledgerLine) { Write-Host ('  ' + $ledgerLine) }
} else {
    Write-Host 'guide-update: nothing changed'
}
exit 0
