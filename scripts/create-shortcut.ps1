# Creates the desktop shortcuts:
#   howlness (dev)        OpenRouter
#   howlness (dev, mock)  deterministic mock provider, no key needed
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$desktop = [Environment]::GetFolderPath('Desktop')
$sourceIcon = Join-Path $root 'apps\desktop\src-tauri\icons\icon.ico'
$script = Join-Path $root 'scripts\dev-app.ps1'

# Explorer will not draw an icon whose file carries the Low integrity label, and a
# checkout written by a sandboxed process can end up labelled that way: the shortcut
# then silently falls back to the generic page glyph. Keep the shortcut's icon in the
# per-user launcher folder (next to launch.vbs) and make sure it is Medium, so the
# logo survives the checkout moving or being relabelled.
$launcherDir = Join-Path $env:LOCALAPPDATA 'howlness'
$icon = Join-Path $launcherDir 'howlness.ico'
$launcher = Join-Path $launcherDir 'launch.vbs'
if (-not (Test-Path -LiteralPath $sourceIcon)) { throw "Missing icon: $sourceIcon" }
New-Item -ItemType Directory -Force -Path $launcherDir | Out-Null
Copy-Item -LiteralPath $sourceIcon -Destination $icon -Force
& icacls $icon /setintegritylevel Medium | Out-Null
if ($LASTEXITCODE -ne 0) {
  Write-Warning "Could not set the icon's integrity level; shortcuts may show a generic icon."
}

$shell = New-Object -ComObject WScript.Shell

# Explorer caches a shortcut's icon per link path; tell it the icon is there now.
if (-not ('HowlnessShellNotify' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class HowlnessShellNotify {
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  public static extern void SHChangeNotify(uint eventId, uint flags, string item1, IntPtr item2);
}
'@
}

function New-HowlnessShortcut($name, $extraArgs, $description) {
  $target = Join-Path $desktop "$name.lnk"
  $shortcut = $shell.CreateShortcut($target)
  # wscript runs launch.vbs, which starts dev-app.ps1 with no console window at all (a hidden PowerShell would
  # still flash one). The output goes to %LOCALAPPDATA%\howlness\dev.log.
  $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
  $shortcut.Arguments = "`"$launcher`" $extraArgs".Trim()
  $shortcut.WorkingDirectory = $root
  $shortcut.IconLocation = "$icon,0"
  $shortcut.Description = $description
  $shortcut.WindowStyle = 1
  $shortcut.Save()
  [HowlnessShellNotify]::SHChangeNotify(0x00002000, 0x0005, $target, [IntPtr]::Zero) # SHCNE_UPDATEITEM | SHCNF_PATHW
  Write-Host "Shortcut created: $target"
}

# A shortcut pinned to the Start menu or the taskbar is a copy: Explorer keeps its own .lnk under
# User Pinned and an old copy still starts a console PowerShell. Rebuild pinned copies that point at
# this checkout, so a pin made before the hidden launcher keeps working.
function Update-PinnedShortcuts($extraArgs, $description) {
  $pinned = @(
    (Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'),
    (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs')
  )
  foreach ($folder in $pinned) {
    if (-not (Test-Path -LiteralPath $folder)) { continue }
    $links = @(Get-ChildItem -LiteralPath $folder -Filter *.lnk -Recurse -ErrorAction SilentlyContinue)
    foreach ($link in $links) {
      $old = $shell.CreateShortcut($link.FullName)
      $isHowlness = $link.Name -like 'howlness*' -or $old.Arguments -like "*$script*"
      if (-not $isHowlness -or $old.Arguments -like "*$launcher*") { continue }
      $shortcut = $shell.CreateShortcut($link.FullName)
      $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
      $shortcut.Arguments = "`"$launcher`" $extraArgs".Trim()
      $shortcut.WorkingDirectory = $root
      $shortcut.IconLocation = "$icon,0"
      $shortcut.Description = $description
      $shortcut.WindowStyle = 1
      $shortcut.Save()
      Write-Host "Pinned shortcut updated: $($link.FullName)"
    }
  }
}

# The launcher: runs dev-app.ps1 hidden (window style 0) and keeps its output in dev.log. `-Fake` is passed through.
$vbs = @"
' Written by scripts/create-shortcut.ps1; recreate it with: npm run shortcut
Dim shell, args, log, command
Set shell = CreateObject("WScript.Shell")
args = ""
If WScript.Arguments.Count > 0 Then args = " " & WScript.Arguments(0)
log = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%\howlness\dev.log")
command = "cmd.exe /d /c powershell.exe -NoProfile -ExecutionPolicy Bypass -File ""$script"" -Hidden" & args & " > """ & log & """ 2>&1"
shell.CurrentDirectory = "$root"
shell.Run command, 0, False
"@
Set-Content -LiteralPath $launcher -Value $vbs -Encoding ASCII

New-HowlnessShortcut 'howlness (dev)' '' 'howlness — development harness (OpenRouter)'
New-HowlnessShortcut 'howlness (dev, mock)' '-Fake' 'howlness — development harness with the mock provider'
Update-PinnedShortcuts '' 'howlness — development harness (OpenRouter)'
[HowlnessShellNotify]::SHChangeNotify(0x08000000, 0, $null, [IntPtr]::Zero) # SHCNE_ASSOCCHANGED
