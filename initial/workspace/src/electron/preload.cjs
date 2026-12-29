'use strict';

/**
 * Gable & Grid Letterpress Desk — Electron preload.
 *
 * The renderer needs no privileged bridge: it is served by the loopback host
 * and talks HTTP to it. This preload deliberately exposes nothing to the page
 * (no Node APIs, no ipcRenderer). It only stamps the desktop shell version for
 * diagnostics on the isolated preload side.
 */
const { contextBridge } = require('electron');

// Intentionally expose only inert metadata. All desk actions go through HTTP.
contextBridge.exposeInMainWorld('gableGridDesktop', Object.freeze({
  shell: 'electron',
  version: '1.0.0',
}));
