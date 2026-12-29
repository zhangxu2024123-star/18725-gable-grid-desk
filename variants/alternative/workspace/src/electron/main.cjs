'use strict';

/**
 * Gable & Grid Letterpress Desk — Electron main-process entry.
 *
 * Starts the local Gable & Grid host (src/server/server.cjs, which also runs
 * standalone under plain Node) on an OS-assigned loopback port, then opens a
 * BrowserWindow on it. The renderer is sandboxed with context isolation and no
 * Node integration; it only talks HTTP to the loopback host.
 */
const path = require('node:path');
const { app, BrowserWindow } = require('electron');
const { startServer } = require('../server/server.cjs');

let win = null;
let host = null;

async function createWindow() {
  if (!host) {
    const file = path.join(app.getPath('userData'), 'gable-grid-store.json');
    host = await startServer({ port: 0, file });
  }
  win = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: '#f4ecdf',
    show: false,
    title: 'Gable & Grid — Letterpress Desk',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
  await win.loadURL(host.url);
  return win;
}

app.whenReady().then(async () => {
  try {
    await createWindow();
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('Gable & Grid could not start:', err);
    app.quit();
  }
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (host) host.close().catch(() => {});
  if (process.platform !== 'darwin') app.quit();
});

module.exports = { createWindow };
