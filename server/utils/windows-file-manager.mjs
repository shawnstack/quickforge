import path from 'node:path'

const WINDOWS_FILE_MANAGER_REVEAL_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$target = $env:QUICKFORGE_FILE_MANAGER_TARGET
$isDir = $env:QUICKFORGE_FILE_MANAGER_IS_DIR -eq '1'
if (-not $target) { exit 1 }

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class QuickForgeExplorerReveal {
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  private static extern IntPtr ILCreateFromPathW(string pszPath);

  [DllImport("shell32.dll")]
  private static extern int SHOpenFolderAndSelectItems(IntPtr pidlFolder, uint cidl, IntPtr apidl, uint dwFlags);

  [DllImport("shell32.dll")]
  private static extern void ILFree(IntPtr pidl);

  [DllImport("user32.dll")]
  private static extern bool IsIconic(IntPtr hWnd);

  [DllImport("user32.dll")]
  private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

  [DllImport("user32.dll")]
  private static extern IntPtr GetForegroundWindow();

  [DllImport("user32.dll")]
  private static extern uint GetWindowThreadProcessId(IntPtr hWnd, IntPtr lpdwProcessId);

  [DllImport("kernel32.dll")]
  private static extern uint GetCurrentThreadId();

  [DllImport("user32.dll")]
  private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

  [DllImport("user32.dll")]
  private static extern bool BringWindowToTop(IntPtr hWnd);

  [DllImport("user32.dll")]
  private static extern bool SetForegroundWindow(IntPtr hWnd);

  [DllImport("user32.dll")]
  private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

  private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
  private static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);
  private const uint SWP_NOMOVE = 0x0002;
  private const uint SWP_NOSIZE = 0x0001;
  private const uint SWP_SHOWWINDOW = 0x0040;

  public static int RevealFile(string filePath) {
    IntPtr pidl = ILCreateFromPathW(filePath);
    if (pidl == IntPtr.Zero) return -1;
    try {
      return SHOpenFolderAndSelectItems(pidl, 0, IntPtr.Zero, 0);
    } finally {
      ILFree(pidl);
    }
  }

  public static void BringToForeground(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return;
    ShowWindow(hWnd, IsIconic(hWnd) ? 9 : 5);
    IntPtr fg = GetForegroundWindow();
    uint curThread = GetCurrentThreadId();
    uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, IntPtr.Zero) : 0;
    uint targetThread = GetWindowThreadProcessId(hWnd, IntPtr.Zero);
    bool attachedFg = false;
    bool attachedTarget = false;
    try {
      if (fgThread != 0 && fgThread != curThread) {
        attachedFg = AttachThreadInput(curThread, fgThread, true);
      }
      if (targetThread != 0 && targetThread != curThread && targetThread != fgThread) {
        attachedTarget = AttachThreadInput(curThread, targetThread, true);
      }
      BringWindowToTop(hWnd);
      SetForegroundWindow(hWnd);
      if (GetForegroundWindow() != hWnd) {
        SetWindowPos(hWnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
        SetWindowPos(hWnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
        BringWindowToTop(hWnd);
        SetForegroundWindow(hWnd);
      }
    } finally {
      if (attachedTarget) AttachThreadInput(curThread, targetThread, false);
      if (attachedFg) AttachThreadInput(curThread, fgThread, false);
    }
  }
}
'@

function Normalize-LocalPath([string]$p) {
  if (-not $p) { return '' }
  try {
    return [System.IO.Path]::GetFullPath($p).TrimEnd('\')
  } catch {
    return $p.TrimEnd('\')
  }
}

function Find-ExplorerWindowHwnd([string]$dirPath) {
  $shell = New-Object -ComObject Shell.Application
  $matched = [IntPtr]::Zero
  foreach ($w in @($shell.Windows())) {
    try {
      $url = [string]$w.LocationURL
      if (-not $url -or -not $url.StartsWith('file:', [System.StringComparison]::OrdinalIgnoreCase)) { continue }
      $local = Normalize-LocalPath ([Uri]$url).LocalPath
      if ($local -ieq $dirPath) {
        $matched = [IntPtr]::new([int64]$w.HWND)
      }
    } catch {
    }
  }
  return $matched
}

$expectedDir = if ($isDir) { Normalize-LocalPath $target } else { Normalize-LocalPath ([System.IO.Path]::GetDirectoryName($target)) }

if ($isDir) {
  $p = New-Object System.Diagnostics.ProcessStartInfo
  $p.UseShellExecute = $true
  $p.FileName = $target
  [void][System.Diagnostics.Process]::Start($p)
} else {
  $hr = [QuickForgeExplorerReveal]::RevealFile($target)
  if ($hr -lt 0) { exit 2 }
}

$deadline = [DateTime]::UtcNow.AddMilliseconds(2500)
$hwnd = [IntPtr]::Zero
while ([DateTime]::UtcNow -lt $deadline) {
  $hwnd = Find-ExplorerWindowHwnd $expectedDir
  if ($hwnd -ne [IntPtr]::Zero) { break }
  Start-Sleep -Milliseconds 60
}
if ($hwnd -ne [IntPtr]::Zero) {
  [QuickForgeExplorerReveal]::BringToForeground($hwnd)
}
`

const WINDOWS_FILE_MANAGER_REVEAL_ENCODED = Buffer.from(WINDOWS_FILE_MANAGER_REVEAL_SCRIPT, 'utf16le').toString('base64')

/** Reveal a file or folder via Win32 Shell APIs and bring the Explorer window to the foreground. */
export async function openPathInWindowsFileManager(resolved, isDirectory, { env: baseEnv, launch }) {
  const command = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const env = {
    ...baseEnv,
    QUICKFORGE_FILE_MANAGER_TARGET: resolved,
    QUICKFORGE_FILE_MANAGER_IS_DIR: isDirectory ? '1' : '0',
  }
  const args = ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', WINDOWS_FILE_MANAGER_REVEAL_ENCODED]
  await new Promise((resolve, reject) => {
    const child = launch(command, args, {
      shell: false,
      windowsHide: true,
      stdio: 'ignore',
      env,
    })
    let settled = false
    const finish = (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve()
    }
    const timer = setTimeout(() => {
      try {
        child.kill?.('SIGTERM')
      } catch {
        void 0
      }
      finish(new Error('Timed out while opening Windows File Explorer'))
    }, 10_000)
    child.once('error', finish)
    child.once('close', (code) => {
      if (code === 0) finish()
      else finish(new Error(`Windows File Explorer reveal exited with code ${code}`))
    })
  })
}
