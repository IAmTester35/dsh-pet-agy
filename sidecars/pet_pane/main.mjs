/**
 * AGY Pet Sidecar Backend — runs inside Antigravity Desktop.
 * 1. Serves the localized Vietnamese dsh-pet WebM animations, config, click sound,
 *    and live lifecycle state written by hooks/notify.mjs.
 * 2. Launches & manages the Antigravity-anchored transparent Electron overlay so
 *    the pet floats cleanly in the corner of Antigravity.exe (auto-hides on other apps).
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SidecarApp, Response } from 'sidecar_sdk';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = join(__dirname, '..', '..');
const STATE_DIR = join(PLUGIN_ROOT, '.runtime');
const STATE_PATH = join(STATE_DIR, 'state.json');
const OVERLAY_DIR = join(__dirname, 'overlay');
const ELECTRON_USER_DATA = join(STATE_DIR, 'electron-profile');

const HOME = homedir();
const DSH_ROOT = join(HOME, '.dsh');
const DSH_CONFIG_PATH = join(DSH_ROOT, 'dsh-pet', 'main-config.jsonc');
const BUNDLED_CONFIG_PATH = join(PLUGIN_ROOT, 'config', 'pet-config.json');

function getElectronRelPath() {
  if (process.platform === 'win32') return 'electron.exe';
  if (process.platform === 'darwin') return join('Electron.app', 'Contents', 'MacOS', 'Electron');
  return 'electron';
}

const ELECTRON_REL = getElectronRelPath();
const ELECTRON_CANDIDATES = [
  process.env.DSH_PET_ELECTRON_PATH || '',
  join(PLUGIN_ROOT, 'electron', ELECTRON_REL),
  join(DSH_ROOT, 'electron', ELECTRON_REL),
].filter(Boolean);

// Asset lookup order: plugin assets -> user dsh-pet override -> plugin vendor (installed by install.ps1) -> installed dsh-pet package
const WEBM_SEARCH_DIRS = [
  { source: 'plugin', dir: join(PLUGIN_ROOT, 'assets', 'webm') },
  { source: 'override', dir: join(DSH_ROOT, 'dsh-pet', 'main-animation', 'webm') },
  { source: 'vendor', dir: join(PLUGIN_ROOT, 'vendor', 'dsh-pet', 'assets', 'webm') },
  { source: 'builtin', dir: join(DSH_ROOT, 'profiles', 'desktop', 'node_modules', 'dsh-pet', 'assets', 'webm') },
  { source: 'builtin-web', dir: join(DSH_ROOT, 'profiles', 'web', 'node_modules', 'dsh-pet', 'assets', 'webm') },
];

const CLICK_SOUND_CANDIDATES = [
  join(PLUGIN_ROOT, 'assets', 'sound', 'click-duck.wav'),
  join(PLUGIN_ROOT, 'vendor', 'dsh-pet', 'assets', 'sound', 'click-duck.wav'),
  join(DSH_ROOT, 'profiles', 'desktop', 'node_modules', 'dsh-pet', 'assets', 'sound', 'click-duck.wav'),
  join(DSH_ROOT, 'profiles', 'web', 'node_modules', 'dsh-pet', 'assets', 'sound', 'click-duck.wav'),
];

const SEMANTIC_CLIP_CANDIDATES = {
  thinking: ['Work - thinking', '工作状态-思考冒泡'],
  coding: ['Writing code', '写代码', 'Work - busy tapping', '工作状态-忙碌点按'],
  research: ['Notes taking', '轻快记录', 'Work - filing', '工作状态-清点归档'],
  testing: ['Work - busy tapping', '工作状态-忙碌点按'],
  terminal: ['Work - busy tapping', '工作状态-忙碌点按'],
  working: ['Work - busy tapping', '工作状态-忙碌点按'],
  git: ['Work - filing', '工作状态-清点归档'],
  result: ['Work - filing', '工作状态-清点归档'],
  waiting: ['Work - pacing', '工作状态-原地踱步张望'],
  celebrate: ['Work - celebrating', '工作状态-雀跃庆祝'],
  celebrate_brief: ['Work - celebrating', '工作状态-雀跃庆祝'],
  rage: ['Rage at game', '玩游戏气急败坏', 'Work - sighing', '工作状态-垂头叹气冒汗'],
  error: ['Work - sighing', '工作状态-垂头叹气冒汗'],
  yawn: ['Yawning', '哈欠连天'],
  wave: ['Click - wave', '点击回应-元气挥手'],
};

function resolveSemanticClips(index) {
  const out = {};
  for (const [key, candidates] of Object.entries(SEMANTIC_CLIP_CANDIDATES)) {
    const found = candidates.find((name) => index.has(name));
    if (found) out[key] = found;
  }
  return out;
}

const FALLBACK_WORK_STATUS_TEXTS = [
  ['Đang nghĩ chút nha…', 'Để bé xem tiếp đã~', 'Đang gỡ rối cái này…'],
  ['Đang làm rồi nè', 'Đang chạy việc đó nha', 'Đợi bé một xíu~'],
  ['Xong bước này rồi, đi tiếp nhé', 'Ổn rồi, làm tiếp thôi'],
  ['Cần chủ nhân xác nhận đó', 'Chỗ này chờ bạn quyết định nè'],
  ['Xong hết rồi, giỏi quá!', 'Hoàn thành rồi nha~'],
  ['Bước này lỗi rồi…', 'Hình như có gì đó không ổn', 'Kẹt ở đây rồi, xem giúp bé với'],
];

const FALLBACK_CLICK_TEXTS = [
  'Ưm~ chọc bé hoài nha!',
  'Chủ nhân gọi bé hả?',
  'Hì hì, nhột quá đi mất~',
  'Đang tập trung code nha chủ nhân!',
  'Bé vẫn đang trông chừng đó~',
  'Mệt rồi thì nghỉ tay chút đi nè!',
];

function stripJsoncComments(raw) {
  let out = '';
  let inStr = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (inStr) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < raw.length && raw[i] !== '\n') i++;
      out += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i++;
      i++;
      continue;
    }
    out += ch;
  }
  return out;
}

function indexWebmClips() {
  const index = new Map();
  for (const { source, dir } of WEBM_SEARCH_DIRS) {
    if (!existsSync(dir)) continue;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isFile() || !ent.name.toLowerCase().endsWith('.webm')) continue;
      const clipName = ent.name.slice(0, -5);
      if (!index.has(clipName)) {
        index.set(clipName, { path: join(dir, ent.name), source });
      }
    }
  }
  return index;
}

let clipIndex = indexWebmClips();

function loadPetConfig() {
  clipIndex = indexWebmClips();
  const hasClip = (name) => typeof name === 'string' && clipIndex.has(name);
  const filterClips = (arr) => (Array.isArray(arr) ? arr.filter(hasClip) : []);

  let rawCfg = {};
  const cfgFile = existsSync(DSH_CONFIG_PATH) ? DSH_CONFIG_PATH : BUNDLED_CONFIG_PATH;
  if (existsSync(cfgFile)) {
    try {
      rawCfg = JSON.parse(stripJsoncComments(readFileSync(cfgFile, 'utf-8')));
    } catch {
      rawCfg = {};
    }
  }

  const mainPet = Array.isArray(rawCfg.pets)
    ? rawCfg.pets.find((p) => p?.id === 'main') || rawCfg.pets[0]
    : null;
  const anim = rawCfg.animations || {};

  const categories = Array.isArray(anim.categories)
    ? anim.categories
        .map((c) => ({
          id: String(c?.id || 'Khác'),
          weight: Number(c?.weight) || 0,
          noMirror: Boolean(c?.noMirror),
          actions: filterClips(c?.actions),
        }))
        .filter((c) => c.actions.length > 0)
    : [];

  const movesActions = Array.isArray(anim.moves?.actions)
    ? anim.moves.actions
        .filter((a) => hasClip(a?.name))
        .map((a) => ({ name: a.name, params: a.params || {} }))
    : [];

  const workStatus = Array.isArray(anim.events?.workStatus)
    ? anim.events.workStatus.map((v) => {
        if (Array.isArray(v)) return filterClips(v);
        return hasClip(v) ? [v] : [];
      })
    : [];

  const sleepSets = Array.isArray(anim.sleep)
    ? anim.sleep
        .map((s) => ({
          start: filterClips(s?.start),
          loop: filterClips(s?.loop),
          end: filterClips(s?.end),
        }))
        .filter((s) => s.loop.length > 0)
    : [];

  const weights = rawCfg.animationWeights || { idle: 10, turn: 5, move: 5 };
  const clickSoundPath = CLICK_SOUND_CANDIDATES.find((p) => existsSync(p)) || null;

  return {
    petName: mainPet?.name || 'Bé hầu cá voi',
    clipCount: clipIndex.size,
    overrides: [...clipIndex.entries()]
      .filter(([, meta]) => meta.source === 'override' || meta.source === 'plugin')
      .map(([name, meta]) => ({ name, source: meta.source })),
    hasClickSound: Boolean(clickSoundPath),
    overlayAvailable: Boolean(findElectronExe()),
    overlayRunning: Boolean(overlayProc && !overlayProc.killed),
    physics: {
      gravity: Number(rawCfg.physics?.gravity ?? 1400),
      restitution: Number(rawCfg.physics?.restitution ?? 0.72),
      groundFriction: Number(rawCfg.physics?.groundFriction ?? 2.8),
      ceilingBounce: rawCfg.physics?.ceilingBounce !== false,
      throwPower: Number(rawCfg.physics?.throwPower ?? 0.9),
      flightTilt: rawCfg.physics?.flightTilt !== false,
      impactAnimEnabled: rawCfg.physics?.impactAnimEnabled !== false,
    },
    animationWeights: {
      idle: Number(weights.idle ?? 10),
      turn: Number(weights.turn ?? 5),
      move: Number(weights.move ?? 5),
    },
    animations: {
      idle: filterClips(anim.idle),
      turn: filterClips(anim.turn),
      drag: filterClips(anim.drag),
      clicks: filterClips(anim.clicks),
      impacts: filterClips(anim.impacts),
      moves: {
        default: anim.moves?.default || { minDist: 45, maxDist: 160, margin: 16, leadSec: 1.5, tailSec: 1.5 },
        actions: movesActions,
      },
      categories,
      workStatus,
      actionClips: resolveSemanticClips(clipIndex),
      whisper: filterClips(anim.events?.whisper),
      sleep: sleepSets,
    },
    texts: {
      workStatus: Array.isArray(rawCfg.workStatusTexts) && rawCfg.workStatusTexts.length >= 6
        ? rawCfg.workStatusTexts
        : FALLBACK_WORK_STATUS_TEXTS,
      sleepRefuse: Array.isArray(rawCfg.sleepRefuseTexts) && rawCfg.sleepRefuseTexts.length
        ? rawCfg.sleepRefuseTexts
        : ['Bé đang ngủ mà, đừng chọc nữa…'],
      sleepStart: Array.isArray(rawCfg.sleepStartTexts) && rawCfg.sleepStartTexts.length
        ? rawCfg.sleepStartTexts
        : ['Buồn ngủ quá… bé đi chợp mắt xíu nha.'],
      sleepEnd: Array.isArray(rawCfg.sleepEndTexts) && rawCfg.sleepEndTexts.length
        ? rawCfg.sleepEndTexts
        : ['Ưm… bé dậy rồi nè!'],
      clicks: FALLBACK_CLICK_TEXTS,
    },
  };
}

function readAgentState() {
  try {
    if (!existsSync(STATE_PATH)) {
      return { seq: 0, ts: 0, status: 'idle', tier: -1, action: '', tool: '', message: '', hookEvent: '', source: '', mcpAction: '', clip: '', durationMs: 6500, forceBubble: false, noMirror: false, personality: '', notifySound: false, turnDurationSec: 0 };
    }
    const parsed = JSON.parse(readFileSync(STATE_PATH, 'utf-8'));
    return {
      seq: Number(parsed?.seq) || 0,
      ts: Number(parsed?.ts) || 0,
      conversationId: String(parsed?.conversationId || ''),
      status: String(parsed?.status || 'idle'),
      tier: Number.isFinite(parsed?.tier) ? parsed.tier : -1,
      action: String(parsed?.action || ''),
      tool: String(parsed?.tool || ''),
      message: String(parsed?.message || ''),
      hookEvent: String(parsed?.hookEvent || ''),
      source: String(parsed?.source || ''),
      mcpAction: String(parsed?.mcpAction || ''),
      clip: String(parsed?.clip || ''),
      durationMs: Number(parsed?.durationMs) || 6500,
      forceBubble: Boolean(parsed?.forceBubble),
      noMirror: Boolean(parsed?.noMirror),
      personality: String(parsed?.personality || ''),
      notifySound: Boolean(parsed?.notifySound),
      turnDurationSec: Number(parsed?.turnDurationSec) || 0,
    };
  } catch {
    return { seq: 0, ts: 0, status: 'idle', tier: -1, action: '', tool: '', message: '', hookEvent: '', source: '', mcpAction: '', clip: '', durationMs: 6500, forceBubble: false, noMirror: false, personality: '', notifySound: false, turnDurationSec: 0 };
  }
}

function writeManualState(patch) {
  const prev = readAgentState();
  const next = {
    seq: prev.seq + 1,
    ts: Date.now(),
    conversationId: prev.conversationId || '',
    hookEvent: 'ManualTest',
    status: String(patch?.status || 'idle'),
    tier: Number.isFinite(patch?.tier) ? patch.tier : -1,
    action: String(patch?.action || ''),
    tool: String(patch?.tool || ''),
    message: String(patch?.message || ''),
    notifySound: Boolean(patch?.notifySound),
    turnDurationSec: Number(patch?.turnDurationSec) || 0,
  };
  mkdirSync(STATE_DIR, { recursive: true });
  const tmp = `${STATE_PATH}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(next), 'utf-8');
  renameSync(tmp, STATE_PATH);
  return next;
}

// ---------------------------------------------------------------------------
// Electron Window-Anchored Overlay Lifecycle
// ---------------------------------------------------------------------------
let overlayProc = null;
let overlayVisible = true;
let boundPort = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || 0);

function findElectronExe() {
  return ELECTRON_CANDIDATES.find((p) => existsSync(p)) || null;
}

function sendOverlayCmd(cmd) {
  if (!overlayProc || overlayProc.killed || !overlayProc.stdin?.writable) return false;
  try {
    overlayProc.stdin.write(JSON.stringify(cmd) + '\n');
    return true;
  } catch {
    return false;
  }
}

function stopOverlay() {
  if (!overlayProc) return;
  const p = overlayProc;
  overlayProc = null;
  try {
    if (p.stdin?.writable) p.stdin.write(JSON.stringify({ type: 'quit' }) + '\n');
  } catch {}
  setTimeout(() => {
    try { if (!p.killed) p.kill(); } catch {}
  }, 500);
}

function startOverlay() {
  if (process.env.AGY_PET_NO_OVERLAY === '1') return false;
  if (overlayProc && !overlayProc.killed) {
    overlayVisible = true;
    sendOverlayCmd({ type: 'show' });
    return true;
  }
  const exe = findElectronExe();
  if (!exe || !boundPort) {
    console.error('[agy-pet] Electron executable not found or port missing; overlay skipped.');
    return false;
  }
  mkdirSync(ELECTRON_USER_DATA, { recursive: true });
  const entry = join(OVERLAY_DIR, 'electron-main.cjs');
  // Strip Electron/Node env vars inherited from Antigravity host so electron.exe
  // launches as a real GUI Electron app instead of falling back to plain Node mode.
  const childEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  delete childEnv.NODE_OPTIONS;
  delete childEnv.ELECTRON_NO_ASAR;
  childEnv.AGY_PET_URL = `http://127.0.0.1:${boundPort}/overlay`;
  childEnv.AGY_PET_PARENT_PID = String(process.pid);
  childEnv.AGY_PET_USER_DATA = ELECTRON_USER_DATA;
  childEnv.AGY_PET_PREFS_PATH = join(STATE_DIR, 'prefs.json');

  const child = spawn(exe, [entry], {
    cwd: OVERLAY_DIR,
    windowsHide: process.platform === 'win32',
    stdio: ['pipe', 'pipe', 'pipe'],
    env: childEnv,
  });
  overlayProc = child;
  overlayVisible = true;

  child.stdout.on('data', (chunk) => {
    const s = chunk.toString('utf-8').trim();
    if (s) console.log('[agy-pet-overlay]', s);
  });
  child.stderr.on('data', (chunk) => {
    const s = chunk.toString('utf-8').trim();
    if (s && !s.includes('Passthrough is not supported')) {
      console.error('[agy-pet-overlay]', s);
    }
  });
  child.on('exit', (code) => {
    if (overlayProc === child) {
      overlayProc = null;
    }
    console.log(`[agy-pet] overlay exited (code=${code})`);
  });
  console.log(`[agy-pet] launched Antigravity-anchored overlay (pid=${child.pid}) -> http://127.0.0.1:${boundPort}/overlay`);
  return true;
}

process.on('SIGINT', () => { stopOverlay(); process.exit(0); });
process.on('SIGTERM', () => { stopOverlay(); process.exit(0); });
process.on('exit', () => {
  if (overlayProc && !overlayProc.killed) {
    try { overlayProc.kill(); } catch {}
  }
});

// ---------------------------------------------------------------------------
// HTTP Routes
// ---------------------------------------------------------------------------
const app = new SidecarApp();

app.page('/', () => readFileSync(join(__dirname, 'index.html'), 'utf-8'));
app.page('/overlay', () => readFileSync(join(OVERLAY_DIR, 'overlay.html'), 'utf-8'));

app.api(
  '/styles.css',
  () => new Response(readFileSync(join(__dirname, 'styles.css'), 'utf-8'), {
    contentType: 'text/css; charset=utf-8',
    headers: { 'Cache-Control': 'no-cache' },
  }),
  'GET',
);

app.api(
  '/app.js',
  () => new Response(readFileSync(join(__dirname, 'app.js'), 'utf-8'), {
    contentType: 'application/javascript; charset=utf-8',
    headers: { 'Cache-Control': 'no-cache' },
  }),
  'GET',
);

app.api(
  '/overlay.css',
  () => new Response(readFileSync(join(OVERLAY_DIR, 'overlay.css'), 'utf-8'), {
    contentType: 'text/css; charset=utf-8',
    headers: { 'Cache-Control': 'no-cache' },
  }),
  'GET',
);

app.api(
  '/overlay.js',
  () => new Response(readFileSync(join(OVERLAY_DIR, 'overlay.js'), 'utf-8'), {
    contentType: 'application/javascript; charset=utf-8',
    headers: { 'Cache-Control': 'no-cache' },
  }),
  'GET',
);

app.api('/api/config', () => loadPetConfig(), 'GET');

app.api('/api/state', (data) => {
  const st = readAgentState();
  const since = Number(data?.since);
  if (Number.isFinite(since) && since === st.seq) {
    return { unchanged: true, seq: st.seq, serverNow: Date.now() };
  }
  return { ...st, serverNow: Date.now() };
}, 'GET');

app.api('/api/webm', (data) => {
  const name = typeof data?.name === 'string' ? data.name : '';
  if (!name || name.includes('..') || name.includes('/') || name.includes('\\')) {
    return new Response('invalid clip name', { status: 400 });
  }
  let entry = clipIndex.get(name);
  if (!entry) {
    clipIndex = indexWebmClips();
    entry = clipIndex.get(name);
  }
  if (!entry || !existsSync(entry.path)) {
    return new Response('clip not found', { status: 404 });
  }
  return new Response(readFileSync(entry.path), {
    contentType: 'video/webm',
    headers: { 'Cache-Control': 'private, max-age=86400' },
  });
}, 'GET');

app.api('/api/sound', () => {
  const soundPath = CLICK_SOUND_CANDIDATES.find((p) => existsSync(p));
  if (!soundPath) return new Response('not found', { status: 404 });
  return new Response(readFileSync(soundPath), {
    contentType: 'audio/wav',
    headers: { 'Cache-Control': 'private, max-age=86400' },
  });
}, 'GET');

app.api('/api/test-status', (data) => writeManualState(data), 'POST');

app.api('/api/overlay-status', () => ({
  available: Boolean(findElectronExe()),
  running: Boolean(overlayProc && !overlayProc.killed),
  visible: overlayVisible,
}), 'GET');

app.api('/api/overlay-control', (data) => {
  const action = String(data?.action || '');
  if (action === 'show') {
    const ok = startOverlay();
    overlayVisible = ok;
    return { ok, running: Boolean(overlayProc && !overlayProc.killed), visible: overlayVisible };
  }
  if (action === 'hide') {
    overlayVisible = false;
    sendOverlayCmd({ type: 'hide' });
    return { ok: true, running: Boolean(overlayProc && !overlayProc.killed), visible: false };
  }
  if (action === 'reset') {
    if (!overlayProc || overlayProc.killed) startOverlay();
    overlayVisible = true;
    sendOverlayCmd({ type: 'reset' });
    return { ok: true, running: Boolean(overlayProc && !overlayProc.killed), visible: true };
  }
  if (action === 'resize' && Number.isFinite(Number(data?.petWidth))) {
    const w = Math.max(140, Math.min(460, Math.round(Number(data.petWidth))));
    sendOverlayCmd({ type: 'resize', petWidth: w });
    return { ok: true, petWidth: w };
  }
  if (action === 'restart') {
    stopOverlay();
    setTimeout(() => startOverlay(), 400);
    return { ok: true };
  }
  return { ok: false, error: 'unknown action' };
}, 'POST');

const server = await app.run();
boundPort = server?.address?.()?.port || boundPort;
startOverlay();
