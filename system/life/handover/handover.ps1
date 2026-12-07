# handover.ps1 - 交接单：交接的是「记忆」，不是「数据」
#
# 2026-11-24 用户：「你不需要总结这个东西，我只是让你把昨天那些没干完的活记下来，这个东西每天
# 去看就有了，每天都刷新有记录的，我让你交接是交接记忆，不是交接数据，数据都是有样本的。」
#
# 所以这张单只有两处手写 + 一处自动指针：
#   一、还没干完的活（手写，脚本不覆盖）
#   二、这一轮定下的事（手写：规则/判据/口径 + 出处，脚本不覆盖）
#   三、最近发生了什么（自动：1-工作 最近 5 条，只贴日期+开头，是指针不是总结）
# 数字状态一律不写——每天去看记录、跑脚本就有。

param()

$ErrorActionPreference = 'Continue'
. (Join-Path $PSScriptRoot '..\..\..\_root.ps1')

$out = Join-Path $Root 'track\misc\交接单.md'
$work = Join-Path $Root 'notebook\1-工作.md'

$recent = @()
if (Test-Path $work) {
    $all = @(Get-Content $work -Encoding UTF8 | Where-Object { $_ -match '^- \[' })
    if ($all.Count -gt 0) {
        $n = [Math]::Min(5, $all.Count)
        $recent = $all[($all.Count - $n)..($all.Count - 1)]
    }
}

$body = New-Object System.Collections.Generic.List[string]
$body.Add('# 交接单')
$body.Add('')
$body.Add('> 交接的是记忆，不是数据。数字每天自己刷新（`1-工作.md`、`track\baseline.json`、各脚本现跑），这里不抄。')
$body.Add('> 只写两样：还没干完的活、这一轮定下的事（带出处）。')
$body.Add('')
$body.Add('## 一、还没干完的活')
$body.Add('')
$body.Add('<!-- handover:todo:start -->')
$body.Add('- （人写；上一版内容会原样保留）')
$body.Add('<!-- handover:todo:end -->')
$body.Add('')
$body.Add('## 二、这一轮定下的事')
$body.Add('')
$body.Add('<!-- handover:decided:start -->')
$body.Add('- （人写：规则/判据/口径 + 文件:行号；上一版内容会原样保留）')
$body.Add('<!-- handover:decided:end -->')
$body.Add('')
$body.Add('## 三、最近发生了什么（自动，只贴指针）')
$body.Add('')
foreach ($r in $recent) {
    $body.Add('- ' + $r.Substring(0, [Math]::Min(60, $r.Length)).Replace('- [', ''))
}
$body.Add('')
$body.Add('## 四、开工先读')
$body.Add('')
$body.Add('1. `notebook\0-核心.md`')
$body.Add('2. `track\theory\总纲-压缩版-20261122.md`（只指路，不含数字）')
$body.Add('3. 本单的一、二节')
$body.Add('')

$newText = ($body -join "`r`n") + "`r`n"

if (Test-Path $out) {
    $old = [IO.File]::ReadAllText($out, [Text.Encoding]::UTF8)
    foreach ($k in @('todo', 'decided')) {
        $m = [regex]::Match($old, ('(?s)<!-- handover:' + $k + ':start -->(.*?)<!-- handover:' + $k + ':end -->'))
        if ($m.Success) {
            $newText = [regex]::Replace($newText, ('(?s)<!-- handover:' + $k + ':start -->.*?<!-- handover:' + $k + ':end -->'), ('<!-- handover:' + $k + ':start -->' + $m.Groups[1].Value + '<!-- handover:' + $k + ':end -->'))
        }
    }
}

[IO.File]::WriteAllText($out, $newText, (New-Object Text.UTF8Encoding($false)))
Write-Host ('handover: wrote {0} ({1} B), recent rows: {2}' -f $out, (Get-Item $out).Length, $recent.Count)
