# Zero-dependency Windows PowerShell fallback window tracker for Antigravity.exe
# Used automatically when no real python.exe is installed on the machine.
param([int]$OwnPid = -1)

$ErrorActionPreference = 'SilentlyContinue'

$cs = @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public static class AgyWinTracker {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("shcore.dll")]
    public static extern int SetProcessDpiAwareness(int awareness);
    [DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern int GetWindowTextLengthW(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("dwmapi.dll")]
    public static extern int DwmGetWindowAttribute(IntPtr hWnd, int attr, out RECT rect, int size);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool QueryFullProcessImageNameW(IntPtr hProcess, int flags, StringBuilder exeName, ref int size);
    [DllImport("kernel32.dll")]
    public static extern bool CloseHandle(IntPtr h);

    private static readonly Dictionary<uint, string> PidCache = new Dictionary<uint, string>();

    public static void InitDpi() {
        try { SetProcessDpiAwareness(2); }
        catch { try { SetProcessDPIAware(); } catch {} }
    }

    public static bool IsPidAlive(int pid) {
        if (pid <= 0) return true;
        IntPtr h = OpenProcess(0x1000, false, (uint)pid);
        if (h == IntPtr.Zero) return false;
        CloseHandle(h);
        return true;
    }

    public static string GetExeName(uint pid) {
        if (pid == 0) return "";
        string cached;
        if (PidCache.TryGetValue(pid, out cached)) return cached;
        string name = "";
        IntPtr h = OpenProcess(0x1000, false, pid);
        if (h != IntPtr.Zero) {
            try {
                var sb = new StringBuilder(512);
                int sz = sb.Capacity;
                if (QueryFullProcessImageNameW(h, 0, sb, ref sz)) {
                    name = Path.GetFileName(sb.ToString()).ToLowerInvariant();
                }
            } finally {
                CloseHandle(h);
            }
        }
        if (PidCache.Count > 512) PidCache.Clear();
        PidCache[pid] = name;
        return name;
    }

    public static void ClearCache() { PidCache.Clear(); }

    private static bool TryGetRect(IntPtr hwnd, out RECT r) {
        r = new RECT();
        if (DwmGetWindowAttribute(hwnd, 9, out r, Marshal.SizeOf(typeof(RECT))) != 0) {
            if (!GetWindowRect(hwnd, out r)) return false;
        }
        return (r.Right - r.Left) >= 200 && (r.Bottom - r.Top) >= 150;
    }

    public static string PollJson(int ownPid) {
        IntPtr fg = GetForegroundWindow();
        uint fgPid = 0;
        if (fg != IntPtr.Zero) GetWindowThreadProcessId(fg, out fgPid);
        string fgExe = GetExeName(fgPid);
        bool fgTarget = fgExe == "antigravity.exe";
        bool fgOwn = (ownPid > 0 && fgPid == (uint)ownPid);

        RECT best = new RECT();
        if (fgTarget && IsWindowVisible(fg) && !IsIconic(fg) && TryGetRect(fg, out best)) {
            return string.Format("{{\"visible\":true,\"left\":{0},\"top\":{1},\"right\":{2},\"bottom\":{3}}}", best.Left, best.Top, best.Right, best.Bottom);
        }
        if (!fgTarget && !fgOwn) {
            return "{\"visible\":false}";
        }

        long bestArea = 0;
        bool found = false;
        EnumWindows((hwnd, lp) => {
            if (!IsWindowVisible(hwnd) || IsIconic(hwnd)) return true;
            if (GetWindowTextLengthW(hwnd) == 0) return true;
            uint p;
            GetWindowThreadProcessId(hwnd, out p);
            if (GetExeName(p) != "antigravity.exe") return true;
            RECT r;
            if (!TryGetRect(hwnd, out r)) return true;
            long area = (long)(r.Right - r.Left) * (long)(r.Bottom - r.Top);
            if (area > bestArea) {
                bestArea = area;
                best = r;
                found = true;
            }
            return true;
        }, IntPtr.Zero);

        if (found) {
            return string.Format("{{\"visible\":true,\"left\":{0},\"top\":{1},\"right\":{2},\"bottom\":{3}}}", best.Left, best.Top, best.Right, best.Bottom);
        }
        return "{\"visible\":false}";
    }
}
"@

Add-Type -TypeDefinition $cs -Language CSharp
[AgyWinTracker]::InitDpi()

$last = ""
$tick = 0
while ($true) {
    $tick++
    if ($tick % 80 -eq 0) { [AgyWinTracker]::ClearCache() }
    if (-not [AgyWinTracker]::IsPidAlive($OwnPid)) { break }
    $cur = [AgyWinTracker]::PollJson($OwnPid)
    if ($cur -ne $last) {
        $last = $cur
        [Console]::Out.WriteLine($cur)
        [Console]::Out.Flush()
    }
    Start-Sleep -Milliseconds 140
}
