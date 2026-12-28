/**
 * AGY Pet — Antigravity-Anchored Transparent Electron Overlay
 * Floats strictly over the Antigravity Desktop window (auto-hides on other apps),
 * never steals keyboard focus (showInactive), click-through on transparent margins,
 * supports smooth dragging, throw physics inside Antigravity bounds, and context menu.
 */
const { app, BrowserWindow, Menu, ipcMain, screen } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const OVERLAY_URL = process.env.AGY_PET_URL || '';
const PARENT_PID = Number(process.env.AGY_PET_PARENT_PID || 0);
const USER_DATA_DIR = process.env.AGY_PET_USER_DATA || '';

if (USER_DATA_DIR) {
  app.setPath('userData', USER_DATA_DIR);
}
if (process.platform === 'win32') {
  app.disableHardwareAcceleration(); // crisp transparent WebM alpha on Windows DWM without GPU flicker
}
app.commandLine.appendSwitch('disable-http-cache');

const BUBBLE_HEADROOM = 92;
const ASPECT = 9 / 16;
const MIN_PET_WIDTH = 160;
const MAX_PET_WIDTH = 460;
const PREFS_PATH = process.env.AGY_PET_PREFS_PATH || path.join(__dirname, '..', '..', '..', '.runtime', 'prefs.json');

function loadPrefs() {
  try {
    if (fs.existsSync(PREFS_PATH)) {
      return JSON.parse(fs.readFileSync(PREFS_PATH, 'utf-8')) || {};
    }
  } catch {}
  return {};
}

let savePrefsTimer = null;
function scheduleSavePrefs(extra = {}) {
  clearTimeout(savePrefsTimer);
  savePrefsTimer = setTimeout(() => {
    try {
      const prev = loadPrefs();
      const next = {
        ...prev,
        petWidth,
        relRight: Math.round(relRight),
        relBottom: Math.round(relBottom),
        ...extra,
      };
      fs.mkdirSync(path.dirname(PREFS_PATH), { recursive: true });
      fs.writeFileSync(PREFS_PATH, JSON.stringify(next, null, 2), 'utf-8');
    } catch {}
  }, 150);
}

const initialPrefs = loadPrefs();

let win = null;
let tracker = null;
let petWidth = Math.max(MIN_PET_WIDTH, Math.min(MAX_PET_WIDTH, Math.round(Number(initialPrefs.petWidth) || 280)));
let winW = petWidth + 32;
let winH = Math.round(petWidth * ASPECT) + BUBBLE_HEADROOM;

// Current Antigravity window bounds in Electron DIP coordinates
let agyBounds = null;
let agyVisible = false;
let manualHidden = false;
let menuOpen = false;

// Anchor offset relative to Antigravity's bottom-right corner
let relRight = Number.isFinite(Number(initialPrefs.relRight)) ? Number(initialPrefs.relRight) : 18;
let relBottom = Number.isFinite(Number(initialPrefs.relBottom)) ? Number(initialPrefs.relBottom) : 104;

// Drag & Throw physics (in DIP coordinates)
let isDragging = false;
let dragStartWinX = 0;
let dragStartWinY = 0;
let dragStartCurX = 0;
let dragStartCurY = 0;
let vx = 0;
let vy = 0;
let physX = 0;
let physY = 0;
let physTimer = null;

function isParentAlive() {
  if (!PARENT_PID) return true;
  try {
    process.kill(PARENT_PID, 0);
    return true;
  } catch {
    return false;
  }
}

function clampToAgy(x, y) {
  if (!agyBounds) return { x, y, hitX: false, hitY: false, floorHit: false };
  const minX = agyBounds.x + 4;
  const maxX = Math.max(minX, agyBounds.x + agyBounds.width - winW - 4);
  const minY = agyBounds.y + 36;
  const maxY = Math.max(minY, agyBounds.y + agyBounds.height - winH - 12);

  let nx = x;
  let ny = y;
  let hitX = false;
  let hitY = false;
  let floorHit = false;

  if (nx < minX) { nx = minX; hitX = true; }
  else if (nx > maxX) { nx = maxX; hitX = true; }

  if (ny < minY) { ny = minY; hitY = true; }
  else if (ny > maxY) { ny = maxY; floorHit = true; }

  return { x: nx, y: ny, hitX, hitY, floorHit };
}

function syncRelFromPos(x, y) {
  if (!agyBounds) return;
  relRight = Math.max(4, agyBounds.x + agyBounds.width - (x + winW));
  relBottom = Math.max(12, agyBounds.y + agyBounds.height - (y + winH));
}

function applyAnchoredPosition() {
  if (!win || win.isDestroyed() || !agyBounds) return;
  const rawX = agyBounds.x + agyBounds.width - winW - relRight;
  const rawY = agyBounds.y + agyBounds.height - winH - relBottom;
  const { x, y } = clampToAgy(rawX, rawY);
  physX = x;
  physY = y;
  win.setBounds({ x: Math.round(x), y: Math.round(y), width: winW, height: winH });
}

function updateVisibility() {
  if (!win || win.isDestroyed()) return;
  const shouldShow = (agyVisible || menuOpen) && !manualHidden && Boolean(agyBounds);
  if (shouldShow) {
    if (!isDragging && !physTimer) {
      applyAnchoredPosition();
    }
    if (!win.isVisible()) {
      win.showInactive();
      win.setAlwaysOnTop(true, 'floating');
      win.webContents.send('pet:cmd', { type: 'visibility', visible: true });
    }
  } else {
    if (win.isVisible()) {
      win.webContents.send('pet:cmd', { type: 'visibility', visible: false });
      win.hide();
    }
  }
}

function stopPhysics() {
  if (physTimer) {
    clearInterval(physTimer);
    physTimer = null;
  }
  vx = 0;
  vy = 0;
}

function startThrowPhysics(initVx, initVy) {
  stopPhysics();
  if (!agyBounds || !win || win.isDestroyed()) return;
  const b = win.getBounds();
  physX = b.x;
  physY = b.y;
  vx = Math.max(-1600, Math.min(1600, initVx));
  vy = Math.max(-1600, Math.min(1600, initVy));

  const maxY = Math.max(agyBounds.y + 36, agyBounds.y + agyBounds.height - winH - 12);
  let lastTs = Date.now();

  physTimer = setInterval(() => {
    if (!win || win.isDestroyed() || !agyBounds || isDragging) {
      stopPhysics();
      return;
    }
    const now = Date.now();
    const dt = Math.min(0.04, (now - lastTs) / 1000);
    lastTs = now;

    const airborne = physY < maxY - 1 || Math.abs(vy) > 5;
    if (airborne) {
      vy += 1400 * dt;
      physX += vx * dt;
      physY += vy * dt;
      const c = clampToAgy(physX, physY);
      physX = c.x;
      physY = c.y;

      let hardImpact = false;
      if (c.hitX) {
        if (Math.abs(vx) > 480) hardImpact = true;
        vx = -vx * 0.72;
      }
      if (c.hitY) {
        if (Math.abs(vy) > 480) hardImpact = true;
        vy = -vy * 0.72;
      }
      if (c.floorHit) {
        if (Math.abs(vy) > 620) hardImpact = true;
        vy = Math.abs(vy) > 130 ? -vy * 0.45 : 0;
        vx *= 0.85;
      }
      if (hardImpact) {
        win.webContents.send('pet:bounds-event', { type: 'impact' });
      }
    } else if (Math.abs(vx) > 8) {
      physX += vx * dt;
      vx *= Math.exp(-3.0 * dt);
      const c = clampToAgy(physX, physY);
      physX = c.x;
      if (c.hitX) vx = -vx * 0.65;
    } else {
      syncRelFromPos(physX, physY);
      scheduleSavePrefs();
      stopPhysics();
      win.webContents.send('pet:bounds-event', { type: 'landed' });
      return;
    }

    syncRelFromPos(physX, physY);
    win.setBounds({ x: Math.round(physX), y: Math.round(physY), width: winW, height: winH });
  }, 16);
}

function findRealPythonExe() {
  const home = os.homedir();
  const candidates = [
    process.env.AGY_PET_PYTHON || '',
    path.join(home, 'miniconda3', 'python.exe'),
    path.join(home, 'anaconda3', 'python.exe'),
    path.join(home, 'AppData', 'Local', 'miniconda3', 'python.exe'),
  ];

  // Scan PATH entries while strictly ignoring Microsoft Store WindowsApps aliases
  const pathEnv = process.env.PATH || process.env.Path || '';
  for (const dir of pathEnv.split(';')) {
    const clean = dir.trim();
    if (!clean || clean.toLowerCase().includes('windowsapps')) continue;
    candidates.push(path.join(clean, 'python.exe'));
  }

  // Scan standard Python installer folders under %LOCALAPPDATA%\Programs\Python
  const pyRoot = path.join(home, 'AppData', 'Local', 'Programs', 'Python');
  if (fs.existsSync(pyRoot)) {
    try {
      for (const ent of fs.readdirSync(pyRoot)) {
        candidates.push(path.join(pyRoot, ent, 'python.exe'));
      }
    } catch {}
  }

  for (const p of candidates) {
    if (!p || p.toLowerCase().includes('windowsapps')) continue;
    try {
      if (fs.existsSync(p) && fs.statSync(p).size > 10000) return p;
    } catch {}
  }
  return null;
}

function startWindowTracker() {
  if (process.platform === 'darwin') {
    const macScript = path.join(__dirname, 'mac-tracker.mjs');
    if (fs.existsSync(macScript)) {
      console.log('[win-tracker] macOS detected; using mac-tracker.mjs via bundled Electron Node');
      tracker = spawn(process.execPath, [macScript, String(process.pid)], {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      });
    } else {
      agyBounds = screen.getPrimaryDisplay().workArea;
      agyVisible = true;
      updateVisibility();
      return;
    }
  } else if (process.platform === 'win32') {
    const pyScript = path.join(__dirname, 'win-tracker.py');
    const psScript = path.join(__dirname, 'win-tracker.ps1');
    const pythonExe = findRealPythonExe();

    if (pythonExe) {
      console.log(`[win-tracker] using ${pythonExe}`);
      tracker = spawn(pythonExe, [pyScript, String(process.pid)], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } else if (fs.existsSync(psScript)) {
      console.log('[win-tracker] python not found; using Windows PowerShell fallback');
      tracker = spawn(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psScript, '-OwnPid', String(process.pid)],
        {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
    } else {
      console.error('[win-tracker] No tracker runtime available; falling back to primary workArea.');
      agyBounds = screen.getPrimaryDisplay().workArea;
      agyVisible = true;
      updateVisibility();
      return;
    }
  } else {
    // Linux or other platforms: anchor cleanly to primary display workArea
    agyBounds = screen.getPrimaryDisplay().workArea;
    agyVisible = true;
    updateVisibility();
    return;
  }

  tracker.stderr.on('data', (d) => {
    const msg = d.toString('utf-8').trim();
    if (msg) console.error('[win-tracker]', msg);
  });
  tracker.on('error', (err) => {
    console.error('[win-tracker] spawn error:', err.message);
  });

  let buf = '';
  tracker.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf-8');
    let nl;
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        const prevVis = agyVisible;
        agyVisible = Boolean(msg.visible);
        if (agyVisible) {
          if (msg.fallback) {
            agyBounds = screen.getPrimaryDisplay().workArea;
          } else if (Number.isFinite(msg.left) && Number.isFinite(msg.right)) {
            const rect = {
              x: msg.left,
              y: msg.top,
              width: Math.max(200, msg.right - msg.left),
              height: Math.max(150, msg.bottom - msg.top),
            };
            agyBounds = msg.unit === 'dip' ? rect : screen.screenToDipRect(win, rect);
          }
        }
        if (prevVis !== agyVisible) {
          console.log(`[win-tracker] visible=${agyVisible} bounds=${JSON.stringify(agyBounds)}`);
        }
        updateVisibility();
      } catch {
        // ignore malformed line
      }
    }
  });

  tracker.on('exit', () => {
    tracker = null;
  });
}

function resizeOverlay(nextPetWidth) {
  petWidth = Math.max(MIN_PET_WIDTH, Math.min(MAX_PET_WIDTH, Math.round(nextPetWidth)));
  winW = petWidth + 32;
  winH = Math.round(petWidth * ASPECT) + BUBBLE_HEADROOM;
  scheduleSavePrefs();
  if (win && !win.isDestroyed()) {
    applyAnchoredPosition();
    win.webContents.send('pet:cmd', { type: 'resize', petWidth });
  }
}

function buildContextMenu(st) {
  const send = (payload) => {
    if (win && !win.isDestroyed()) {
      win.webContents.send('pet:cmd', payload);
    }
  };
  return Menu.buildFromTemplate([
    { label: 'Bé hầu cá voi', enabled: false },
    { type: 'separator' },
    { label: 'Hoạt ảnh ngẫu nhiên', click: () => send({ type: 'random' }) },
    {
      label: 'Hội thoại',
      submenu: [
        { label: 'Ăn gì ta?', click: () => send({ type: 'play', clip: 'Yeah what to eat', noMirror: true }) },
        { label: 'Suy tư lẩm bẩm', click: () => send({ type: 'play', clip: 'Deep-think whisper', noMirror: true }) },
      ],
    },
    {
      label: 'Thử trạng thái Agent',
      submenu: [
        { label: 'Đang nghĩ', click: () => send({ type: 'test-status', status: 'thinking', tier: 0, message: 'Đang nghĩ chút nha…' }) },
        { label: 'Đang chạy tool', click: () => send({ type: 'test-status', status: 'working', tier: 1, message: 'Đang chỉnh sửa code nè~' }) },
        { label: 'Xong bước', click: () => send({ type: 'test-status', status: 'result', tier: 2, message: 'Xong bước này rồi, đi tiếp nhé!' }) },
        { label: 'Chờ xác nhận', click: () => send({ type: 'test-status', status: 'waiting', tier: 3, message: 'Chỗ này chờ chủ nhân chọn nè~' }) },
        { label: 'Hoàn thành', click: () => send({ type: 'test-status', status: 'success', tier: 4, message: 'Xong hết rồi, giỏi quá!' }) },
        { label: 'Gặp lỗi', click: () => send({ type: 'test-status', status: 'error', tier: 5, message: 'Úi, bước này lỗi rồi…' }) },
      ],
    },
    {
      label: st.sleeping ? 'Đánh thức' : 'Đi ngủ',
      click: () => send({ type: 'toggle-sleep' }),
    },
    { type: 'separator' },
    {
      label: 'Theo dõi trạng thái Agent',
      type: 'checkbox',
      checked: st.followAgent !== false,
      click: () => send({ type: 'toggle-follow' }),
    },
    {
      label: 'Âm thanh khi chạm',
      type: 'checkbox',
      checked: Boolean(st.soundEnabled),
      click: () => send({ type: 'toggle-sound' }),
    },
    {
      label: `Kích thước (${petWidth}px)`,
      submenu: [
        { label: 'Phóng to (+20px)', enabled: petWidth < MAX_PET_WIDTH, click: () => resizeOverlay(petWidth + 20) },
        { label: 'Thu nhỏ (-20px)', enabled: petWidth > MIN_PET_WIDTH, click: () => resizeOverlay(petWidth - 20) },
        { type: 'separator' },
        { label: 'Rất nhỏ (180px)', type: 'radio', checked: petWidth === 180, click: () => resizeOverlay(180) },
        { label: 'Nhỏ (220px)', type: 'radio', checked: petWidth === 220, click: () => resizeOverlay(220) },
        { label: 'Vừa (280px)', type: 'radio', checked: petWidth === 280, click: () => resizeOverlay(280) },
        { label: 'Lớn (340px)', type: 'radio', checked: petWidth === 340, click: () => resizeOverlay(340) },
        { label: 'Rất lớn (420px)', type: 'radio', checked: petWidth === 420, click: () => resizeOverlay(420) },
      ],
    },
    {
      label: 'Đưa về góc dưới-phải',
      click: () => {
        stopPhysics();
        relRight = 18;
        relBottom = 104;
        scheduleSavePrefs();
        applyAnchoredPosition();
      },
    },
    { type: 'separator' },
    {
      label: 'Ẩn tạm overlay',
      click: () => {
        manualHidden = true;
        updateVisibility();
      },
    },
  ]);
}

function createWindow() {
  win = new BrowserWindow({
    width: winW,
    height: winH,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload-overlay.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: true,
    },
  });

  win.setAlwaysOnTop(true, 'floating');
  if (process.platform === 'darwin') {
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }
  win.setIgnoreMouseEvents(true, { forward: true });

  const url = OVERLAY_URL || 'about:blank';
  win.loadURL(url);
  win.webContents.on('did-finish-load', () => {
    if (win && !win.isDestroyed()) {
      win.webContents.send('pet:cmd', { type: 'resize', petWidth });
    }
  });

  win.on('closed', () => {
    win = null;
  });
}

// IPC handlers
ipcMain.on('pet:ignore-mouse', (_ev, ignore) => {
  if (!win || win.isDestroyed() || isDragging) return;
  win.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
});

ipcMain.on('pet:drag-start', (_ev, { screenX, screenY }) => {
  if (!win || win.isDestroyed()) return;
  stopPhysics();
  isDragging = true;
  win.setIgnoreMouseEvents(false);
  const b = win.getBounds();
  dragStartWinX = b.x;
  dragStartWinY = b.y;
  dragStartCurX = screenX;
  dragStartCurY = screenY;
});

ipcMain.on('pet:drag-move', (_ev, { screenX, screenY }) => {
  if (!win || win.isDestroyed() || !isDragging) return;
  const rawX = dragStartWinX + (screenX - dragStartCurX);
  const rawY = dragStartWinY + (screenY - dragStartCurY);
  const { x, y } = clampToAgy(rawX, rawY);
  physX = x;
  physY = y;
  syncRelFromPos(x, y);
  win.setBounds({ x: Math.round(x), y: Math.round(y), width: winW, height: winH });
});

ipcMain.on('pet:drag-end', (_ev, { vx: ivx, vy: ivy }) => {
  if (!isDragging) return;
  isDragging = false;
  if (Math.hypot(ivx || 0, ivy || 0) > 120) {
    startThrowPhysics(ivx || 0, ivy || 0);
  } else {
    syncRelFromPos(physX, physY);
    scheduleSavePrefs();
  }
});

ipcMain.on('pet:nudge-x', (_ev, dx) => {
  if (!win || win.isDestroyed() || isDragging || physTimer || !agyBounds) return;
  const b = win.getBounds();
  const c = clampToAgy(b.x + dx, b.y);
  physX = c.x;
  physY = c.y;
  syncRelFromPos(c.x, c.y);
  win.setBounds({ x: Math.round(c.x), y: Math.round(c.y), width: winW, height: winH });
  if (c.hitX) {
    win.webContents.send('pet:bounds-event', { type: 'wall-x', hitRight: dx > 0 });
  }
});

ipcMain.on('pet:context-menu', (_ev, state) => {
  if (!win || win.isDestroyed()) return;
  menuOpen = true;
  const menu = buildContextMenu(state || {});
  menu.popup({
    window: win,
    callback: () => {
      menuOpen = false;
      updateVisibility();
    },
  });
});

ipcMain.on('pet:set-size', (_ev, w) => resizeOverlay(w));

ipcMain.on('pet:reset-corner', () => {
  stopPhysics();
  manualHidden = false;
  relRight = 18;
  relBottom = 104;
  updateVisibility();
  applyAnchoredPosition();
});

// Parent heartbeat + stdin control commands from sidecar main.mjs
process.stdin.setEncoding('utf-8');
let stdinBuf = '';
process.stdin.on('data', (chunk) => {
  stdinBuf += chunk;
  let nl;
  while ((nl = stdinBuf.indexOf('\n')) !== -1) {
    const line = stdinBuf.slice(0, nl).trim();
    stdinBuf = stdinBuf.slice(nl + 1);
    if (!line) continue;
    try {
      const cmd = JSON.parse(line);
      if (cmd.type === 'show') {
        manualHidden = false;
        updateVisibility();
      } else if (cmd.type === 'hide') {
        manualHidden = true;
        updateVisibility();
      } else if (cmd.type === 'reset') {
        stopPhysics();
        manualHidden = false;
        relRight = 18;
        relBottom = 104;
        updateVisibility();
        applyAnchoredPosition();
      } else if (cmd.type === 'resize' && cmd.petWidth) {
        resizeOverlay(cmd.petWidth);
      } else if (cmd.type === 'quit') {
        app.quit();
      }
    } catch {
      // ignore
    }
  }
});

app.whenReady().then(() => {
  if (process.platform === 'darwin' && app.dock) {
    app.dock.hide();
  }
  createWindow();
  startWindowTracker();

  setInterval(() => {
    if (!isParentAlive()) {
      app.quit();
    }
  }, 2000);
});

app.on('before-quit', () => {
  stopPhysics();
  if (tracker) {
    try { tracker.kill(); } catch {}
    tracker = null;
  }
});

app.on('window-all-closed', () => {
  app.quit();
});
