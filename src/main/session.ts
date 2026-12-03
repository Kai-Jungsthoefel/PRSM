import { app, type BrowserWindow } from 'electron';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Arbeitsstand für den nächsten Start (offene Projekte, Tabs, Kacheln, Terminals).
 * Den Aufbau bestimmt der Renderer (src/renderer/src/session.ts); hier wird er nur
 * als JSON-Text abgelegt und wieder gelesen.
 */
const MAX_SIZE = 64 * 1024 * 1024;

function sessionFile(): string {
  return join(app.getPath('userData'), 'prsm-session.json');
}

export function loadSession(): string | null {
  try {
    return readFileSync(sessionFile(), 'utf8');
  } catch {
    return null;
  }
}

export function saveSession(json: string): void {
  if (typeof json !== 'string' || json.length > MAX_SIZE) return;
  const file = sessionFile();
  mkdirSync(dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  writeFileSync(tmp, json, 'utf8');
  renameSync(tmp, file);
}

// ---------------------------------------------------------------- Schließen

let guarded: BrowserWindow | null = null;
let closeAllowed = false;
let answerTimer: NodeJS.Timeout | null = null;

/**
 * Bevor das Fenster zugeht, fragt es den Renderer: Der speichert den Arbeitsstand
 * samt Terminal-Inhalt und fragt nach, wenn noch Befehle laufen. Meldet er sich
 * nicht (Oberfläche hängt oder lädt noch), geht das Fenster nach kurzer Zeit trotzdem zu.
 */
export function guardClose(win: BrowserWindow): void {
  guarded = win;
  let rendererGone = false;
  win.webContents.on('render-process-gone', () => {
    rendererGone = true;
  });
  // Windows fährt herunter: nicht aufhalten
  win.on('session-end', () => {
    closeAllowed = true;
  });
  win.on('close', (event) => {
    const wc = win.webContents;
    if (closeAllowed || rendererGone || wc.isDestroyed() || wc.isLoading()) return;
    event.preventDefault();
    if (!answerTimer) answerTimer = setTimeout(closeNow, 3000);
    wc.send('app:close-request');
  });
}

/** Antwort des Renderers: wait = er fragt gerade nach, close = jetzt schließen, stay = offen bleiben. */
export function answerClose(answer: string): void {
  if (answerTimer) clearTimeout(answerTimer);
  answerTimer = null;
  if (answer === 'close') closeNow();
}

function closeNow(): void {
  answerTimer = null;
  closeAllowed = true;
  if (guarded && !guarded.isDestroyed()) guarded.close();
}
