# Creates the desktop shortcuts:
#   howlness (dev)        OpenRouter
#   howlness (dev, mock)  deterministic mock provider, no key needed
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$desktop = [Environment]::GetFolderPath('Desktop')
$sourceIcon = Join-Path $root 'apps\desktop\build\icon.ico'
$script = Join-Path $root 'scripts\dev-launch.mjs'

# Explorer will not draw an icon whose file carries the Low integrity label, and a
# checkout written by a sandboxed process can end up labelled that way: the shortcut
# then silently falls back to the generic page glyph. Keep the shortcut's icon in the
# per-user folder (%LOCALAPPDATA%\howlness) and make sure it is Medium, so the
# logo survives the checkout moving or being relabelled.
$launcherDir = Join-Path $env:LOCALAPPDATA 'howlness'
$icon = Join-Path $launcherDir 'howlness.ico'
# The hidden wscript launcher earlier versions wrote here; endpoint protection flags it, so it is removed (with its log).
$oldLauncher = Join-Path $launcherDir 'launch.vbs'
$oldLog = Join-Path $launcherDir 'dev.log'
$oldDevScript = Join-Path $root 'scripts\dev-app.ps1'
# The shortcut starts Node briefly; the launcher detaches the dev loop and writes its output to a log.
$nodeCandidates = @($env:HOWLNESS_NODE, (Join-Path $root '.tools\node\node.exe'))
$nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
if ($nodeCommand) { $nodeCandidates += $nodeCommand.Source }
$node = $null
foreach ($candidate in $nodeCandidates) {
  if (-not $candidate) { continue }
  try {
    $resolved = (Get-Command $candidate -ErrorAction Stop).Source
    $version = & $resolved --version 2>$null
    if ($version -and ([version]($version.TrimStart('v'))) -ge [version]'22.19.0') {
      $node = $resolved
      break
    }
  } catch {
    # try the next Node.js candidate
  }
}
if (-not $node) { throw 'howlness desktop shortcuts need Node.js 22.19+; install it or set HOWLNESS_NODE.' }
function Get-LaunchArgs($extraArgs) { "`"$script`" $extraArgs".Trim() }
# The dev window's AppUserModelID (DEV_APP_USER_MODEL_ID in apps/desktop/electron/logic.ts). Windows groups a running
# window with the shortcut that carries the same ID: without it, a pinned shortcut (whose own ID is node.exe's) and the
# window show as two taskbar buttons, and the window falls back to electron.exe's icon.
$appUserModelId = 'com.howlness.app.dev'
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

# WScript.Shell cannot set System.AppUserModel.ID on a shortcut; the shell property store can.
if (-not ('HowlnessLinkId' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class HowlnessLinkId {
  [StructLayout(LayoutKind.Sequential, Pack = 4)]
  struct PropertyKey { public Guid fmtid; public uint pid; }
  [StructLayout(LayoutKind.Explicit, Size = 24)]
  struct PropVariant { [FieldOffset(0)] public ushort vt; [FieldOffset(8)] public IntPtr ptr; }
  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPropertyStore {
    void GetCount(out uint count);
    void GetAt(uint index, out PropertyKey key);
    void GetValue(ref PropertyKey key, out PropVariant value);
    void SetValue(ref PropertyKey key, ref PropVariant value);
    void Commit();
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHGetPropertyStoreFromParsingName(string path, IntPtr bindContext, int flags, ref Guid iid,
    [MarshalAs(UnmanagedType.Interface)] out IPropertyStore store);
  [DllImport("ole32.dll")]
  static extern int PropVariantClear(ref PropVariant value);
  static PropertyKey AppUserModelId = new PropertyKey { fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), pid = 5 };
  const ushort VT_LPWSTR = 31;

  static IPropertyStore Open(string path, int flags) {
    Guid iid = typeof(IPropertyStore).GUID;
    IPropertyStore store;
    SHGetPropertyStoreFromParsingName(path, IntPtr.Zero, flags, ref iid, out store);
    return store;
  }
  public static void Set(string path, string id) {
    IPropertyStore store = Open(path, 2); // GPS_READWRITE
    PropVariant value = new PropVariant { vt = VT_LPWSTR, ptr = Marshal.StringToCoTaskMemUni(id) };
    try { store.SetValue(ref AppUserModelId, ref value); store.Commit(); }
    finally { PropVariantClear(ref value); Marshal.ReleaseComObject(store); }
  }
  public static string Get(string path) {
    IPropertyStore store = Open(path, 0); // GPS_DEFAULT
    PropVariant value;
    try {
      store.GetValue(ref AppUserModelId, out value);
      string id = value.vt == VT_LPWSTR ? Marshal.PtrToStringUni(value.ptr) : null;
      PropVariantClear(ref value);
      return id;
    } finally { Marshal.ReleaseComObject(store); }
  }
}
'@
}

function Set-HowlnessShortcut($path, $extraArgs, $description) {
  $shortcut = $shell.CreateShortcut($path)
  $shortcut.TargetPath = $node
  $shortcut.Arguments = Get-LaunchArgs $extraArgs
  $shortcut.WorkingDirectory = $root
  $shortcut.IconLocation = "$icon,0"
  $shortcut.Description = $description
  $shortcut.WindowStyle = 1
  $shortcut.Save()
  [HowlnessLinkId]::Set($path, $appUserModelId)
  [HowlnessShellNotify]::SHChangeNotify(0x00002000, 0x0005, $path, [IntPtr]::Zero) # SHCNE_UPDATEITEM | SHCNF_PATHW
}

function New-HowlnessShortcut($name, $extraArgs, $description) {
  $target = Join-Path $desktop "$name.lnk"
  Set-HowlnessShortcut $target $extraArgs $description
  Write-Host "Shortcut created: $target"
}

# A shortcut pinned to the Start menu or the taskbar is a copy: Explorer keeps its own .lnk under User Pinned. Rebuild
# dev pins that point at this checkout (or at the old launch.vbs) so they run the same command as the desktop shortcuts
# and carry the window's AppUserModelID, so the running window lights up the pin instead of adding a second button.
# Only dev shortcuts: the installed app's own "howlness" shortcut (from its installer) already carries com.howlness.app.
function Update-PinnedShortcuts() {
  $pinned = @(
    (Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'),
    (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs')
  )
  foreach ($folder in $pinned) {
    if (-not (Test-Path -LiteralPath $folder)) { continue }
    $links = @(Get-ChildItem -LiteralPath $folder -Filter *.lnk -Recurse -ErrorAction SilentlyContinue)
    foreach ($link in $links) {
      $old = $shell.CreateShortcut($link.FullName)
      $isDev = $link.Name -like 'howlness (dev*' -or $old.Arguments -like "*$script*" -or
        $old.Arguments -like "*$oldDevScript*" -or $old.Arguments -like "*$oldLauncher*"
      if (-not $isDev) { continue }
      $mock = $link.Name -like '*mock*' -or $old.Arguments -like '*-Fake*'
      $extraArgs = if ($mock) { '--fake' } else { '' }
      $description = if ($mock) { 'howlness — development harness with the mock provider' } else { 'howlness — development harness (OpenRouter)' }
      $current = $old.TargetPath -eq $node -and $old.Arguments -eq (Get-LaunchArgs $extraArgs) -and
        [HowlnessLinkId]::Get($link.FullName) -eq $appUserModelId
      if ($current) { continue }
      Set-HowlnessShortcut $link.FullName $extraArgs $description
      Write-Host "Pinned shortcut updated: $($link.FullName)"
    }
  }
}

New-HowlnessShortcut 'howlness (dev)' '' 'howlness — development harness (OpenRouter)'
New-HowlnessShortcut 'howlness (dev, mock)' '--fake' 'howlness — development harness with the mock provider'
Update-PinnedShortcuts
foreach ($stale in @($oldLauncher, $oldLog)) {
  if (Test-Path -LiteralPath $stale) {
    Remove-Item -LiteralPath $stale -Force
    Write-Host "Removed: $stale"
  }
}
[HowlnessShellNotify]::SHChangeNotify(0x08000000, 0, $null, [IntPtr]::Zero) # SHCNE_ASSOCCHANGED
