# _root.ps1 -- the one place that knows where this installation lives (PowerShell side)
#
# Mirror of core/root.mjs. Scripts dot-source this instead of defining their own path:
#   . (Join-Path $PSScriptRoot '_root.ps1')
#
# Why (2026-11-08): 24 scripts each defined $Root themselves, in 4 different spellings
# ($Root / $root / $ROOT / $base), and 4 of them actually pointed at a SUBDIRECTORY while
# still calling it $Root -- so the same name meant two different things.
#
# Defines:
#   $Root      installation root
#   $Notebook  $Root\notebook
#   $Track     $Root\track
#   $Core      $Root\core
#
# Order: COO_ROOT environment variable, else the directory containing this file.

# 2026-11-08: 只填空值。若调用者已经声明了 -Root（如 dep-check.ps1 的探针会传入测试目录），
# 绝不能覆盖——否则就是"参数被内部赋值覆盖"那个老坑，探针会测错对象。
# 用法：. (Join-Path $PSScriptRoot '_root.ps1')  然后直接用 $Root/$Notebook/$Track/$Core
if (-not $Root) {
    if ($env:COO_ROOT) {
        $Root = (Resolve-Path $env:COO_ROOT).Path
    } else {
        $Root = $PSScriptRoot
    }
    # 断言只管"我自己推断出来的值"。调用者显式传进来的（比如 dep-check 的探针传测试样本目录）
    # 不校验——否则测试场景会被自己人打回去（2026-11-08 实踩：探针从"报环"变成"root looks wrong"）。
    if (-not (Test-Path (Join-Path $Root 'track'))) {
        throw "root looks wrong: $Root (no track/ inside)"
    }
}

$Notebook = Join-Path $Root 'notebook'
$Track = Join-Path $Root 'track'
$Core = Join-Path $Root 'core'

# 2026-11-22: path table (core/interface/paths.json) — scripts must not hardcode track file paths.
# usage: $p = Get-CooPath 'pending'
function Get-CooPath([string]$key) {
    $pf = Join-Path (Join-Path $Root 'core\interface') 'paths.json'
    if (-not $script:CooPaths) { $script:CooPaths = (Get-Content $pf -Raw -Encoding UTF8 | ConvertFrom-Json) }
    $rel = $script:CooPaths.$key
    if (-not $rel) { throw ("paths.json has no key: " + $key) }
    return (Join-Path $Root ($rel -replace '/', '\'))
}

# 2026-12-05: 脚本入口也走索引。调用方只写逻辑名（Get-CooTool verify），
# 文件搬到哪里只改 core/interface/paths.json 的 tools 表——这就是"路径归骨架管"。
function Get-CooTool([string]$name) {
    if (-not $script:CooPaths) {
        $pf = Join-Path (Join-Path $Root 'core\interface') 'paths.json'
        $script:CooPaths = (Get-Content $pf -Raw -Encoding UTF8 | ConvertFrom-Json)
    }
    $rel = $script:CooPaths.tools.$name
    if ($rel) { return (Join-Path $Root ($rel -replace '/', '\')) }
    $hit = Get-ChildItem -Path (Join-Path $Root 'system') -Recurse -Filter ($name + '.ps1') -File -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($hit) { return $hit.FullName }
    throw ("no such tool: " + $name)
}