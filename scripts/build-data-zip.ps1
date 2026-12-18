# 把插件依赖（国标 / 模板 / _data）打包成一个发布用 zip。
# 用法：powershell -ExecutionPolicy Bypass -File .\scripts\build-data-zip.ps1
# 产出：<仓库>\dist\ntfhjs-deps-<版本>.zip（约 280 MB，上传到 GitHub Release，不要提交进仓库）
[CmdletBinding()]
param(
    [string]$DataRoot = (Join-Path $env:USERPROFILE '.dsh\ntfhjs'),
    [string]$OutDir = (Join-Path $PSScriptRoot '..\dist'),
    [string]$Version = '1.7.0',
    [string]$ZipName = ''
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

Write-Host "数据目录：$DataRoot"
if (-not (Test-Path $DataRoot)) {
    throw "找不到数据目录：$DataRoot。先在本机把 国标\ 模板\ _data\ 准备好。"
}

$needDirs = @('国标', '模板', '_data')
foreach ($d in $needDirs) {
    $p = Join-Path $DataRoot $d
    if (-not (Test-Path $p)) { throw "缺目录：$p" }
    $n = (Get-ChildItem $p -File -Recurse | Measure-Object).Count
    Write-Host ("  {0}\  {1} 个文件" -f $d, $n)
    if ($n -eq 0) { throw "目录是空的：$p（空目录打进去没用，用户解压后还是缺文件）" }
}

# 只认最新版模板：围护 v7、热源表 v18（功率密度）、计算书 v3、明细 v7（明细与技能 assets 同源，两处都放）
$required = @(
    '国标\GB50736',
    '国标\GB50189',
    '模板\围护结构参数录入表_v7',
    '模板\室内热源参数表_v18',
    '模板\工程计算书_模板_v3',
    '模板\房间负荷计算明细_模板v7',
    '_data\城市气象库.json',
    '_data\规范参数库.json',
    '_data\规范索引.json'
)
# 这些旧版不该再出现在依赖包里，发现就提醒（打了会让人不知道用哪份）
$forbidden = @('模板\围护结构参数录入表_v6', '模板\室内热源参数表_v15', '模板\室内热源参数表_v16',
               '模板\室内热源参数表_v17', '模板\室内热源参数表_v18_功率密度', '模板\工程计算书模板.xlsx',
               '模板\房间负荷计算明细_模板_v4', '模板\房间负荷计算明细_模板v5', '模板\房间负荷计算明细_模板v6',
               '模板\工程计算书_模板_v2')
$stale = @()
foreach ($f in $forbidden) {
    if (Get-ChildItem -Path (Join-Path $DataRoot $f) -ErrorAction SilentlyContinue) { $stale += $f }
}
if ($stale.Count -gt 0) {
    Write-Warning ("模板目录里还有旧版，先删掉再打包：`n  " + ($stale -join "`n  "))
}
$missing = @()
foreach ($item in $required) {
    # 没写扩展名的是「前缀匹配」（如 国标\GB50736 → GB50736-2012 …pdf）
    $pattern = if ($item -match '\.[A-Za-z0-9]+$') { $item } else { "$item*" }
    $hit = Get-ChildItem -Path (Join-Path $DataRoot $pattern) -ErrorAction SilentlyContinue
    if (-not $hit) { $missing += $item }
}
if ($missing.Count -gt 0) {
    Write-Warning ("以下必需项没找到，打出来的包在别人机器上仍会报缺：`n  " + ($missing -join "`n  "))
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
if (-not $ZipName) { $ZipName = ("ntfhjs-deps-{0}.zip" -f $Version) }
if ($ZipName -notmatch '\.zip$') { $ZipName += '.zip' }
$zip = Join-Path $OutDir $ZipName
if (Test-Path $zip) { Remove-Item $zip -Force }

Write-Host "正在压缩（约 300 MB，需要几分钟）…"
# 不用 Compress-Archive：PowerShell 5.1 写出的条目名用反斜杠（国标\a.pdf），
# 解压到 macOS/Linux 或别的解压工具里会变成一个怪文件名。这里手工写正斜杠。
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [System.IO.Compression.ZipFile]::Open($zip, 'Create')
try {
    foreach ($d in $needDirs) {
        $dir = Join-Path $DataRoot $d
        $files = Get-ChildItem $dir -File -Recurse | Where-Object {
            $_.FullName -notmatch '\\_data\\缓存\\' -and $_.Name -notmatch '\.bak_' -and $_.Name -notmatch '抽检'
        }
        foreach ($f in $files) {
            $rel = $f.FullName.Substring($DataRoot.Length).TrimStart('\', '/')
            $entryName = $rel -replace '\\', '/'
            [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $archive, $f.FullName, $entryName,
                [System.IO.Compression.CompressionLevel]::Optimal)
        }
    }
    # 顺手把数据目录里的说明 README.txt 放进包根，用户解压后一眼能看到放哪
    $readme = Join-Path $DataRoot 'README.txt'
    if (Test-Path $readme) {
        [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
            $archive, $readme, 'README.txt',
            [System.IO.Compression.CompressionLevel]::Optimal)
    }
} finally {
    $archive.Dispose()
}

$size = [math]::Round((Get-Item $zip).Length / 1MB, 1)
Write-Host ""
Write-Host ("已生成：{0}（{1} MB）" -f $zip, $size)
Write-Host "下一步：到 GitHub Releases 里新建 tag（如 v$Version），把这个 zip 作为附件上传。"
Write-Host "注意：GitHub 单个仓库文件上限 100 MB，所以这个包只能走 Release，不能 git add。"
