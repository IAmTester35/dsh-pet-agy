/**
 * Lightweight macOS window tracker for Antigravity Desktop.
 * Prefers the event-driven native Swift binary (`mac-tracker-native`, ~0% CPU,
 * no System Events, no Accessibility permission needed).
 * Falls back to low-frequency `osascript -l JavaScript` (JXA) if the binary is absent.
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const NATIVE_BIN = join(__dirname, 'mac-tracker-native');
const OWN_PID = Number(process.argv[2] || -1);

// Use native Swift helper when compiled (event-driven NSWorkspace + CGWindowListCopyWindowInfo)
if (existsSync(NATIVE_BIN)) {
  const child = spawn(NATIVE_BIN, [String(Number.isFinite(OWN_PID) ? OWN_PID : -1)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  child.on('exit', (code) => process.exit(code ?? 0));
  child.on('error', (err) => {
    console.error('[mac-tracker] native spawn error:', err.message);
    process.exit(1);
  });
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      try { child.kill(sig); } catch {}
      process.exit(0);
    });
  }
} else {
  // Fallback JXA polling (slower interval to avoid burning System Events CPU)
  const POLL_MS = 1200;
  const JXA_SCRIPT = `
var ownPid = ${Number.isFinite(OWN_PID) ? OWN_PID : -1};
var se = Application('System Events');
var front = null;
try {
  var procs = se.applicationProcesses.whose({ frontmost: true })();
  if (procs && procs.length > 0) front = procs[0];
} catch (e) {}

if (!front) {
  JSON.stringify({ visible: false });
} else {
  var fname = '';
  var fpid = -1;
  try { fname = String(front.name() || ''); } catch (e) {}
  try { fpid = Number(front.unixId() || -1); } catch (e) {}

  var isTarget = (fname === 'Antigravity');
  var isOwn = (ownPid > 0 && fpid === ownPid);

  if (!isTarget && !isOwn) {
    JSON.stringify({ visible: false });
  } else {
    var targetProc = isTarget ? front : null;
    if (!targetProc) {
      try {
        var all = se.applicationProcesses.whose({ name: 'Antigravity' })();
        if (all && all.length > 0) targetProc = all[0];
      } catch (e) {}
    }
    var rect = null;
    if (targetProc) {
      try {
        var wins = targetProc.windows();
        var bestArea = 0;
        for (var j = 0; j < wins.length; j++) {
          try {
            var pos = wins[j].position();
            var sz = wins[j].size();
            if (pos && sz && sz[0] >= 200 && sz[1] >= 150) {
              var area = sz[0] * sz[1];
              if (area > bestArea) {
                bestArea = area;
                rect = { left: Math.round(pos[0]), top: Math.round(pos[1]), right: Math.round(pos[0] + sz[0]), bottom: Math.round(pos[1] + sz[1]) };
              }
            }
          } catch (e) {}
        }
      } catch (e) {}
    }
    if (rect) {
      JSON.stringify({ visible: true, unit: 'dip', left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });
    } else {
      JSON.stringify({ visible: false });
    }
  }
}
`;

  const isParentAlive = () => {
    if (OWN_PID <= 0) return true;
    try { process.kill(OWN_PID, 0); return true; } catch { return false; }
  };

  let lastLine = '';
  let inFlight = false;
  const pollOnce = () => {
    if (!isParentAlive()) process.exit(0);
    if (inFlight) return;
    inFlight = true;
    execFile('osascript', ['-l', 'JavaScript', '-e', JXA_SCRIPT], { timeout: 1500 }, (err, stdout) => {
      inFlight = false;
      if (err || !stdout) return;
      const line = stdout.trim();
      if (!line.startsWith('{') || !line.endsWith('}')) return;
      if (line !== lastLine) {
        lastLine = line;
        process.stdout.write(line + '\n');
      }
    });
  };
  pollOnce();
  setInterval(pollOnce, POLL_MS);
}
