# Creates the desktop shortcuts:
#   howlness (dev)        OpenRouter
#   howlness (dev, mock)  deterministic mock provider, no key needed
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$desktop = [Environment]::GetFolderPath('Desktop')
$sourceIcon = Join-Path $root 'apps\desktop\build\icon.ico'
$script = Join-Path $root 'scripts\dev-app.ps1'

# Explorer will not draw an icon whose file carries the Low integrity label, and a
# checkout written by a sandboxed process can end up labelled that way: the shortcut
# then silently falls back to the generic page glyph. Keep the shortcut's icon in the
# per-user launcher folder (next to launch.vbs) and make sure it is Medium, so the
# logo survives the checkout moving or being relabelled.
$launcherDir = Join-Path $env:LOCALAPPDATA 'howlness'
$icon = Join-Path $launcherDir 'howlness.ico'
$launcher = Join-Path $launcherDir 'launch.vbs'
# The dev window's AppUserModelID (DEV_APP_USER_MODEL_ID in apps/desktop/electron/logic.ts). Windows groups a running
# window with the shortcut that carries the same ID: without it, a pinned shortcut (whose own ID is wscript's) and the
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
  [HowlnessLinkId]::Set($target, $appUserModelId)
  [HowlnessShellNotify]::SHChangeNotify(0x00002000, 0x0005, $target, [IntPtr]::Zero) # SHCNE_UPDATEITEM | SHCNF_PATHW
  Write-Host "Shortcut created: $target"
}

# A shortcut pinned to the Start menu or the taskbar is a copy: Explorer keeps its own .lnk under
# User Pinned and an old copy still starts a console PowerShell. Rebuild pinned copies that point at
# this checkout, so a pin made before the hidden launcher keeps working, and give every dev pin the window's
# AppUserModelID so the running window lights up the pin instead of adding a second button. Only dev shortcuts:
# the installed app's own "howlness" shortcut (from its installer) already carries com.howlness.app.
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
      $isDev = $link.Name -like 'howlness (dev*' -or $old.Arguments -like "*$script*" -or $old.Arguments -like "*$launcher*"
      if (-not $isDev) { continue }
      if ($old.Arguments -like "*$launcher*") {
        if ([HowlnessLinkId]::Get($link.FullName) -ne $appUserModelId) {
          [HowlnessLinkId]::Set($link.FullName, $appUserModelId)
          [HowlnessShellNotify]::SHChangeNotify(0x00002000, 0x0005, $link.FullName, [IntPtr]::Zero)
          Write-Host "Pinned shortcut grouped with the window: $($link.FullName)"
        }
        continue
      }
      $shortcut = $shell.CreateShortcut($link.FullName)
      $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
      $shortcut.Arguments = "`"$launcher`" $extraArgs".Trim()
      $shortcut.WorkingDirectory = $root
      $shortcut.IconLocation = "$icon,0"
      $shortcut.Description = $description
      $shortcut.WindowStyle = 1
      $shortcut.Save()
      [HowlnessLinkId]::Set($link.FullName, $appUserModelId)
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
