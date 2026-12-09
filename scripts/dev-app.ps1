# Starts the howlness development harness: Vite + the Tauri window + the engine.
# Used by the desktop shortcuts:
#   howlness (dev)        uses OpenRouter (key from Settings/Credential Manager or OPENROUTER_API_KEY)
#   howlness (dev, mock)  uses the deterministic mock provider, no key needed
param([switch]$Fake, [switch]$Hidden)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Show-Error($message) {
  if ($Hidden) {
    # No console to read from: say it in a dialog (the full output is in %LOCALAPPDATA%\howlness\dev.log).
    Add-Type -AssemblyName System.Windows.Forms
    [void][System.Windows.Forms.MessageBox]::Show("$message`n`nLog: $env:LOCALAPPDATA\howlness\dev.log", 'howlness', 'OK', 'Error')
    exit 1
  }
  Write-Host ''
  Write-Host $message -ForegroundColor Red
  Write-Host ''
  Read-Host 'Press Enter to close'
  exit 1
}

if (Get-Process howlness -ErrorAction SilentlyContinue) {
  Write-Host 'howlness is already running — use its tray icon to show or restart it.' -ForegroundColor Yellow
  Start-Sleep -Seconds 2
  exit 0
}

$minimum = [version]'22.19.0'
$candidates = @($env:HOWLNESS_NODE, (Join-Path $root '.tools\node\node.exe'), 'node') | Where-Object { $_ }
$node = $null
foreach ($candidate in $candidates) {
  try {
    $version = (& $candidate --version 2>$null)
    if ($version -and ([version]($version.TrimStart('v'))) -ge $minimum) { $node = $candidate; break }
  } catch {
    # try the next candidate
  }
}
if (-not $node) {
  Show-Error "howlness needs Node.js $minimum or newer. Install it with:  winget install OpenJS.NodeJS.LTS`nor set HOWLNESS_NODE to a node.exe."
}

$resolved = (Get-Command $node -ErrorAction SilentlyContinue).Source
if (-not $resolved) { $resolved = $node }
$env:HOWLNESS_NODE = $resolved

if ($Fake) {
  $env:HOWLNESS_FAKE_MODEL = '1'
}

Write-Host ''
Write-Host '  howlness — development harness' -ForegroundColor Yellow
Write-Host "  node    $(& $resolved --version)  ($resolved)"
if ($Fake) {
  Write-Host '  model   mock provider (no API calls)' -ForegroundColor Cyan
  Write-Host '          try a message with [tool] or [ask] to exercise approvals and questions'
} else {
  Write-Host '  model   OpenRouter (key from Settings / OPENROUTER_API_KEY)'
}
Write-Host '  close the window to keep it in the tray; the tray menu has Restart harness and Quit.'
Write-Host ''

try {
  npm run tauri -w @howlness/desktop dev
} catch {
  Show-Error $_.Exception.Message
}

if ($LASTEXITCODE -ne 0) {
  Show-Error "tauri dev exited with $LASTEXITCODE."
}
