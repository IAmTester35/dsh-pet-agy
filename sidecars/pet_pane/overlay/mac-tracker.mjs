/**
 * Lightweight macOS window tracker for Antigravity Desktop.
 * Uses built-in macOS `osascript -l JavaScript` (JXA) — zero external dependencies.
 * Outputs JSON lines ONLY when visibility or window rect changes.
 * Coordinates are logical macOS points (matching Electron DIP coordinates 1:1).
 */
import { execFile } from 'node:child_process';

const OWN_PID = Number(process.argv[2] || -1);
const POLL_MS = 260;

// JXA script:
// 1. Reads frontmost process name + unix id (works without Accessibility permission on most macOS versions).
// 2. If frontmost is Antigravity (or our own Electron overlay PID), attempts to read Antigravity's
//    front window position & size. If Accessibility permission has not been granted yet, returns
//    { visible: true, fallback: true } so the pet still auto-shows/hides with Antigravity!
const JXA_SCRIPT = `
ObjC.import('stdlib');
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

  var isTarget = /antigravity/i.test(fname);
  var isOwn = (ownPid > 0 && fpid === ownPid);

  if (!isTarget && !isOwn) {
    JSON.stringify({ visible: false });
  } else {
    var targetProc = isTarget ? front : null;
    if (!targetProc) {
      try {
        var all = se.applicationProcesses();
        for (var i = 0; i < all.length; i++) {
          var n = '';
          try { n = String(all[i].name() || ''); } catch (e) {}
          if (/antigravity/i.test(n)) { targetProc = all[i]; break; }
        }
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
      JSON.stringify({ visible: true, unit: 'dip', fallback: true });
    }
  }
}
`;

function isParentAlive() {
  if (OWN_PID <= 0) return true;
  try {
    process.kill(OWN_PID, 0);
    return true;
  } catch {
    return false;
  }
}

let lastLine = '';
let inFlight = false;

function pollOnce() {
  if (!isParentAlive()) {
    process.exit(0);
  }
  if (inFlight) return;
  inFlight = true;

  execFile('osascript', ['-l', 'JavaScript', '-e', JXA_SCRIPT], { timeout: 1500 }, (err, stdout) => {
    inFlight = false;
    let line = '';
    if (!err && stdout) {
      const trimmed = stdout.trim();
      if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        line = trimmed;
      }
    }
    if (!line) {
      // If osascript fails completely (e.g. strict permission denial), fall back to showing on primary workArea
      line = JSON.stringify({ visible: true, unit: 'dip', fallback: true });
    }
    if (line !== lastLine) {
      lastLine = line;
      process.stdout.write(line + '\n');
    }
  });
}

pollOnce();
setInterval(pollOnce, POLL_MS);
