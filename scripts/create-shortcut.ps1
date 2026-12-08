# Creates the desktop shortcuts:
#   howlness (dev)        OpenRouter
#   howlness (dev, mock)  deterministic mock provider, no key needed
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$desktop = [Environment]::GetFolderPath('Desktop')
$powershell = (Get-Process -Id $PID).Path
$icon = Join-Path $root 'apps\desktop\src-tauri\icons\icon.ico'
$script = Join-Path $root 'scripts\dev-app.ps1'

$shell = New-Object -ComObject WScript.Shell

function New-HowlnessShortcut($name, $extraArgs, $description) {
  $target = Join-Path $desktop "$name.lnk"
  $shortcut = $shell.CreateShortcut($target)
  $shortcut.TargetPath = $powershell
  $shortcut.Arguments = "-NoExit -ExecutionPolicy Bypass -File `"$script`" $extraArgs".Trim()
  $shortcut.WorkingDirectory = $root
  $shortcut.IconLocation = "$icon,0"
  $shortcut.Description = $description
  $shortcut.WindowStyle = 1
  $shortcut.Save()
  Write-Host "Shortcut created: $target"
}

New-HowlnessShortcut 'howlness (dev)' '' 'howlness — development harness (OpenRouter)'
New-HowlnessShortcut 'howlness (dev, mock)' '-Fake' 'howlness — development harness with the mock provider'
