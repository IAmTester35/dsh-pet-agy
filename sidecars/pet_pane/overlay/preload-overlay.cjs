const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('agyOverlay', {
  setIgnoreMouse: (ignore) => ipcRenderer.send('pet:ignore-mouse', Boolean(ignore)),
  startDrag: (screenX, screenY) => ipcRenderer.send('pet:drag-start', { screenX, screenY }),
  moveDrag: (screenX, screenY) => ipcRenderer.send('pet:drag-move', { screenX, screenY }),
  endDrag: (vx, vy) => ipcRenderer.send('pet:drag-end', { vx, vy }),
  nudgeX: (dx) => ipcRenderer.send('pet:nudge-x', Number(dx) || 0),
  openMenu: (state) => ipcRenderer.send('pet:context-menu', state || {}),
  setSize: (petWidth) => ipcRenderer.send('pet:set-size', Number(petWidth) || 240),
  savePrefs: (patch) => ipcRenderer.send('pet:save-prefs', patch || {}),
  resetCorner: () => ipcRenderer.send('pet:reset-corner'),
  onCommand: (fn) => {
    ipcRenderer.on('pet:cmd', (_ev, payload) => fn(payload));
  },
  onBoundsEvent: (fn) => {
    ipcRenderer.on('pet:bounds-event', (_ev, payload) => fn(payload));
  },
});
