"""
Lightweight Win32 window tracker for Antigravity.exe.
Prints JSON lines ONLY when visibility or window rect changes.
Exits cleanly when parent stdin closes or parent PID terminates.
"""
import ctypes
import ctypes.wintypes as wt
import json
import os
import sys
import time

# Enable Per-Monitor DPI Awareness so coordinates are true physical pixels
# matching Electron's screen.screenToDipRect().
try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)
except Exception:
    try:
        ctypes.windll.user32.SetProcessDPIAware()
    except Exception:
        pass

user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32
dwmapi = ctypes.windll.dwmapi

EnumWindows = user32.EnumWindows
EnumWindowsProc = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
GetForegroundWindow = user32.GetForegroundWindow
GetWindowThreadProcessId = user32.GetWindowThreadProcessId
IsWindowVisible = user32.IsWindowVisible
IsIconic = user32.IsIconic
GetWindowRect = user32.GetWindowRect
GetWindowTextLengthW = user32.GetWindowTextLengthW
OpenProcess = kernel32.OpenProcess
QueryFullProcessImageNameW = kernel32.QueryFullProcessImageNameW
CloseHandle = kernel32.CloseHandle
DwmGetWindowAttribute = dwmapi.DwmGetWindowAttribute

PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
DWMWA_EXTENDED_FRAME_BOUNDS = 9

OWN_PID = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else -1
TARGET_EXES = {"antigravity.exe"}

pid_name_cache = {}


def get_exe_name(pid: int) -> str:
    if pid <= 0:
        return ""
    if pid in pid_name_cache:
        return pid_name_cache[pid]
    name = ""
    h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if h:
        try:
            buf = ctypes.create_unicode_buffer(512)
            sz = wt.DWORD(512)
            if QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(sz)):
                name = os.path.basename(buf.value).lower()
        finally:
            CloseHandle(h)
    if len(pid_name_cache) > 512:
        pid_name_cache.clear()
    pid_name_cache[pid] = name
    return name


def get_pid_for_hwnd(hwnd: int) -> int:
    if not hwnd:
        return 0
    pid = wt.DWORD()
    GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    return int(pid.value)


def get_frame_rect(hwnd: int):
    r = wt.RECT()
    hr = DwmGetWindowAttribute(
        hwnd,
        DWMWA_EXTENDED_FRAME_BOUNDS,
        ctypes.byref(r),
        ctypes.sizeof(r),
    )
    if hr != 0:
        if not GetWindowRect(hwnd, ctypes.byref(r)):
            return None
    w = r.right - r.left
    h = r.bottom - r.top
    if w < 200 or h < 150:
        return None
    return (int(r.left), int(r.top), int(r.right), int(r.bottom))


def find_antigravity_window(fg_hwnd: int):
    fg_pid = get_pid_for_hwnd(fg_hwnd)
    fg_exe = get_exe_name(fg_pid)
    fg_is_target = fg_exe in TARGET_EXES
    fg_is_own = (OWN_PID > 0 and fg_pid == OWN_PID)

    # Fast path: foreground window IS Antigravity itself
    if fg_is_target and IsWindowVisible(fg_hwnd) and not IsIconic(fg_hwnd):
        rect = get_frame_rect(fg_hwnd)
        if rect:
            return True, rect

    # If user clicked our pet overlay or a menu, keep anchored to the best visible Antigravity window
    if not (fg_is_target or fg_is_own):
        return False, None

    best_rect = None
    best_area = 0

    def cb(hwnd, _):
        nonlocal best_rect, best_area
        if not IsWindowVisible(hwnd) or IsIconic(hwnd):
            return True
        if GetWindowTextLengthW(hwnd) == 0:
            return True
        pid = get_pid_for_hwnd(hwnd)
        if get_exe_name(pid) not in TARGET_EXES:
            return True
        rect = get_frame_rect(hwnd)
        if not rect:
            return True
        area = (rect[2] - rect[0]) * (rect[3] - rect[1])
        if area > best_area:
            best_area = area
            best_rect = rect
        return True

    EnumWindows(EnumWindowsProc(cb), 0)
    if best_rect:
        return True, best_rect
    return False, None


def main():
    last_payload = None
    tick = 0
    while True:
        # Refresh PID cache periodically in case PIDs get reused
        tick += 1
        if tick % 80 == 0:
            pid_name_cache.clear()

        # Exit if parent Electron process is gone
        if OWN_PID > 0:
            h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, OWN_PID)
            if not h:
                break
            CloseHandle(h)

        fg = GetForegroundWindow()
        visible, rect = find_antigravity_window(fg)
        if visible and rect:
            payload = {
                "visible": True,
                "left": rect[0],
                "top": rect[1],
                "right": rect[2],
                "bottom": rect[3],
            }
        else:
            payload = {"visible": False}

        if payload != last_payload:
            last_payload = payload
            try:
                sys.stdout.write(json.dumps(payload) + "\n")
                sys.stdout.flush()
            except BrokenPipeError:
                break

        time.sleep(0.14)


if __name__ == "__main__":
    main()
