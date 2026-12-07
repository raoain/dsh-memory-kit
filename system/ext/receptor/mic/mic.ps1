# mic.ps1 — 麦克风接收器（物理输入口 → 同一个 sense 入口）。
#
# 2026-12-05 用户：「那不然以后的物理输入就当不存在吗？」——所以物理口不是不存在，
# 它就是 receptor 下一个夹子：设备值 -> 转成文字 -> 交给 core\body\sense\sense.mjs（同一份翻译库）。
# 只做转换，不判断；识别到什么就发什么，认不出的词由翻译库如实报 unmatched。
#
# 用法： mic.ps1                # 一直听（Ctrl+C 停）
#        mic.ps1 -Seconds 20    # 只跑 20 秒（测试用）
param([int]$Seconds = 0, [string]$Root = '')

# 契约：脚本层必须点源 _root.ps1（lint 的 root 契约）
. (Join-Path $PSScriptRoot '..\..\..\..\_root.ps1')

$ErrorActionPreference = 'Stop'
if (-not $Root) { $Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..\..')).Path }
$sense = Join-Path $Root 'core\body\sense\sense.mjs'
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = 'D:\游戏\node.exe' }
if (-not (Test-Path $sense)) { Write-Error "no sense.mjs at $sense"; exit 2 }

Add-Type -AssemblyName System.Speech
$rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine
# 没有默认录音端点时（没插麦/录音设备被禁用），不要崩：这是“设备没接”，不是程序坏。
try {
    $rec.SetInputToDefaultAudioDevice()
} catch {
    Write-Output ("mic: 没有可用的录音输入端点（" + $_.Exception.Message.Split([Environment]::NewLine)[0] + "）")
    Write-Output "mic: 插上麦克风或在系统里启用录音设备后再跑；识别器本身在（" + $rec.RecognizerInfo.Name + "）"
    exit 3
}
# 不写死任何词表：开放听写，识别结果原样交给翻译库（它认不出就报 unmatched）
$rec.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
$rec.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)

Write-Output ("mic: listening on " + $rec.RecognizerInfo.Name + " (" + $rec.RecognizerInfo.Culture + ", zh-CN if available)")

$script:heard = 0
Register-ObjectEvent -InputObject $rec -EventName SpeechRecognized -Action {
    param($sender, $e)
    $text = $e.Result.Text
    if (-not $text) { return }
    $script:heard++
    Write-Output ("mic heard: " + $text)
    & $node $sense --text $text --from voice 2>&1 | ForEach-Object { Write-Output ("  " + $_) }
} | Out-Null

if ($Seconds -gt 0) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 200 }
    $rec.RecognizeAsyncStop()
    Write-Output ("mic: stopped after " + $Seconds + "s, heard=" + $script:heard)
    exit 0
}

while ($true) { Start-Sleep -Seconds 1 }
