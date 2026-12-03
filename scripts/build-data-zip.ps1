# 把插件依赖（国标 / 模板 / _data）打包成一个发布用 zip。
# 用法：powershell -ExecutionPolicy Bypass -File .\scripts\build-data-zip.ps1
# 产出：<仓库>\dist\ntfhjs-deps-<版本>.zip（约 280 MB，上传到 GitHub Release，不要提交进仓库）
[CmdletBinding()]
param(
    [string]$DataRoot = (Join-Path $env:USERPROFILE '.dsh\ntfhjs'),
    [string]$OutDir = (Join-Path $PSScriptRoot '..\dist'),
    [string]$Version = '1.2.0'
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

$required = @(
    '国标\GB50736',
    '国标\GB50189',
    '模板\围护结构参数录入表',
    '模板\室内热源参数表',
    '模板\工程计算书模板',
    '_data\城市气象库.json',
    '_data\规范参数库.json',
    '_data\规范索引.json'
)
$missing = @()
foreach ($item in $required) {
    $hit = Get-ChildItem -Path (Join-Path $DataRoot $item) -ErrorAction SilentlyContinue
    if (-not $hit) { $missing += $item }
}
if ($missing.Count -gt 0) {
    Write-Warning ("以下必需项没找到，打出来的包在别人机器上仍会报缺：`n  " + ($missing -join "`n  "))
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$zip = Join-Path $OutDir ("ntfhjs-deps-{0}.zip" -f $Version)
if (Test-Path $zip) { Remove-Item $zip -Force }

Write-Host "正在压缩（约 280 MB，需要几分钟）…"
$paths = $needDirs | ForEach-Object { Join-Path $DataRoot $_ }
Compress-Archive -Path $paths -DestinationPath $zip -CompressionLevel Optimal

# 顺手把数据目录里的说明 README.txt 放进包根，用户解压后一眼能看到放哪
$readme = Join-Path $DataRoot 'README.txt'
if (Test-Path $readme) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [System.IO.Compression.ZipFile]::Open($zip, 'Update')
    try {
        [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $readme, 'README.txt')
    } finally {
        $archive.Dispose()
    }
}

$size = [math]::Round((Get-Item $zip).Length / 1MB, 1)
Write-Host ""
Write-Host ("已生成：{0}（{1} MB）" -f $zip, $size)
Write-Host "下一步：到 GitHub Releases 里新建 tag（如 v$Version），把这个 zip 作为附件上传。"
Write-Host "注意：GitHub 单个仓库文件上限 100 MB，所以这个包只能走 Release，不能 git add。"
