param(
  [string]$Output = "telegram-sticker-gif-portable.zip"
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Target = Join-Path $Root $Output
$Temp = Join-Path $Root ".pack"

if (Test-Path -LiteralPath $Temp) {
  Remove-Item -LiteralPath $Temp -Recurse -Force
}
New-Item -ItemType Directory -Path $Temp | Out-Null

$Name = "telegram-sticker-gif-portable"
$Stage = Join-Path $Temp $Name
New-Item -ItemType Directory -Path $Stage | Out-Null

$Exclude = @(".downloads", ".pack", ".git", ".agents", ".codex", "cache", "output")
Get-ChildItem -LiteralPath $Root -Force | ForEach-Object {
  if ($Exclude -contains $_.Name) {
    return
  }
  if ($_.FullName -eq $Target) {
    return
  }
  Copy-Item -LiteralPath $_.FullName -Destination $Stage -Recurse -Force
}

$PackedConfig = Join-Path $Stage "config\config.json"
if (Test-Path -LiteralPath $PackedConfig) {
  Remove-Item -LiteralPath $PackedConfig -Force
}

if (Test-Path -LiteralPath $Target) {
  Remove-Item -LiteralPath $Target -Force
}
Compress-Archive -LiteralPath $Stage -DestinationPath $Target -Force
Remove-Item -LiteralPath $Temp -Recurse -Force

Write-Host "Created: $Target"
