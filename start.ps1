# start.ps1 — 入口壳（2026-12-05 搬移后）：本体在 system\life\start.ps1
param([Parameter(ValueFromRemainingArguments = $true)]$Rest)
. (Join-Path $PSScriptRoot '_root.ps1')
& (Join-Path $PSScriptRoot 'system\life\start.ps1') @Rest
