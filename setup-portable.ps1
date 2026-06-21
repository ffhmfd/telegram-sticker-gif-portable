param(
  [string]$NodeVersion = "",
  [switch]$Force
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Downloads = Join-Path $Root ".downloads"
$RuntimeNode = Join-Path $Root "runtime\node"
$VendorFfmpeg = Join-Path $Root "vendor\ffmpeg"

function Ensure-Dir([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) {
    New-Item -ItemType Directory -Path $Path | Out-Null
  }
}

function Download-File([string]$Url, [string]$Target) {
  if ((Test-Path -LiteralPath $Target) -and -not $Force) {
    Write-Host "Using cached download: $Target"
    return
  }

  Write-Host "Downloading: $Url"
  Invoke-WebRequest -Uri $Url -OutFile $Target
}

function Get-LatestNodeVersion() {
  if ($NodeVersion) {
    return $NodeVersion.TrimStart("v")
  }

  Write-Host "Resolving latest Node.js 24.x Windows build..."
  $Listing = Invoke-WebRequest -Uri "https://nodejs.org/dist/latest-v24.x/" -UseBasicParsing
  $Match = [regex]::Match($Listing.Content, "node-v([0-9]+\.[0-9]+\.[0-9]+)-win-x64\.zip")
  if (-not $Match.Success) {
    throw "Could not resolve latest Node.js 24.x download."
  }
  return $Match.Groups[1].Value
}

Ensure-Dir $Downloads
Ensure-Dir (Join-Path $Root "runtime")
Ensure-Dir (Join-Path $Root "vendor")
Ensure-Dir (Join-Path $Root "cache")
Ensure-Dir (Join-Path $Root "output")
Ensure-Dir (Join-Path $Root "config")

$ResolvedNodeVersion = Get-LatestNodeVersion
$NodeZip = Join-Path $Downloads "node-v$ResolvedNodeVersion-win-x64.zip"
$NodeUrl = "https://nodejs.org/dist/v$ResolvedNodeVersion/node-v$ResolvedNodeVersion-win-x64.zip"

if ((-not (Test-Path -LiteralPath (Join-Path $RuntimeNode "node.exe"))) -or $Force) {
  Download-File $NodeUrl $NodeZip
  $NodeExtract = Join-Path $Downloads "node-v$ResolvedNodeVersion-win-x64"
  if (Test-Path -LiteralPath $NodeExtract) {
    Remove-Item -LiteralPath $NodeExtract -Recurse -Force
  }
  if (Test-Path -LiteralPath $RuntimeNode) {
    Remove-Item -LiteralPath $RuntimeNode -Recurse -Force
  }

  Expand-Archive -LiteralPath $NodeZip -DestinationPath $Downloads -Force
  Move-Item -LiteralPath $NodeExtract -Destination $RuntimeNode
  Write-Host "Installed portable Node.js v$ResolvedNodeVersion"
} else {
  Write-Host "Portable Node.js already installed."
}

$FfmpegZip = Join-Path $Downloads "ffmpeg-release-essentials.zip"
$FfmpegUrl = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip"

if ((-not (Test-Path -LiteralPath (Join-Path $VendorFfmpeg "ffmpeg.exe"))) -or $Force) {
  Download-File $FfmpegUrl $FfmpegZip
  $FfmpegExtract = Join-Path $Downloads "ffmpeg-extract"
  if (Test-Path -LiteralPath $FfmpegExtract) {
    Remove-Item -LiteralPath $FfmpegExtract -Recurse -Force
  }
  if (Test-Path -LiteralPath $VendorFfmpeg) {
    Remove-Item -LiteralPath $VendorFfmpeg -Recurse -Force
  }
  Ensure-Dir $FfmpegExtract
  Ensure-Dir $VendorFfmpeg

  Expand-Archive -LiteralPath $FfmpegZip -DestinationPath $FfmpegExtract -Force
  $FfmpegExe = Get-ChildItem -LiteralPath $FfmpegExtract -Filter "ffmpeg.exe" -Recurse | Select-Object -First 1
  $FfprobeExe = Get-ChildItem -LiteralPath $FfmpegExtract -Filter "ffprobe.exe" -Recurse | Select-Object -First 1
  if (-not $FfmpegExe -or -not $FfprobeExe) {
    throw "Downloaded FFmpeg archive did not contain ffmpeg.exe and ffprobe.exe."
  }

  Copy-Item -LiteralPath $FfmpegExe.FullName -Destination (Join-Path $VendorFfmpeg "ffmpeg.exe")
  Copy-Item -LiteralPath $FfprobeExe.FullName -Destination (Join-Path $VendorFfmpeg "ffprobe.exe")
  Write-Host "Installed portable FFmpeg and FFprobe."
} else {
  Write-Host "Portable FFmpeg already installed."
}

$env:PLAYWRIGHT_BROWSERS_PATH = "0"
$Npm = Join-Path $RuntimeNode "npm.cmd"
if (-not (Test-Path -LiteralPath $Npm)) {
  throw "npm.cmd was not found in the portable Node runtime."
}

Write-Host "Installing app dependencies into this project..."
& $Npm install --omit=dev
if ($LASTEXITCODE -ne 0) {
  throw "npm install failed."
}

Write-Host "Installing portable Chromium renderer for TGS stickers..."
& $Npm exec -- playwright install chromium
if ($LASTEXITCODE -ne 0) {
  throw "Playwright Chromium install failed."
}

Write-Host ""
Write-Host "Portable setup complete."
Write-Host "Run: .\convert.bat https://t.me/addstickers/pack_name"
