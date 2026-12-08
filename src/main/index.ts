import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  net,
  Notification,
  protocol,
  screen,
  session,
  shell,
  type BrowserWindowConstructorOptions,
  type WebContents,
} from 'electron';
import type { CaptureOptions, ControlResponse, GitChangedFile, PtyCreateOptions, ProjectPatch, SavedCommand, SkillAction } from '../shared/types';
import { binDir, cliPath, ControlServer, skillDir } from './control';
import { APP_ID, iconPath, setupExplorerMenu, setupMacMenu, setupShortcuts } from './desktop';
import { FileWatcher, listDir, packageScripts, readTextFile, saveImage, savePastedImage, writeTextFile } from './files';
import { gitCommitDetails, gitCommitFileDiff, gitDiff, gitLog, gitShow, gitStatus } from './git';
import { PtyManager } from './pty';
import { answerClose, guardClose, loadSession, saveSession } from './session';
import { SkillLibrary } from './skills';
import { normalizePath, samePath, Store } from './store';
import { SpeechToText } from './stt';
import { originOf, VIEW_SCHEME, ViewServer } from './views';

const TITLEBAR_HEIGHT = 36;
const IS_MAC = process.platform === 'darwin';

// Für Tests: eigener Datenordner, damit die echte Projektliste unberührt bleibt
const testUserData = process.env.PRSM_USER_DATA;
if (testUserData) app.setPath('userData', testUserData);
// Tests laufen im Hintergrund: Fenster außerhalb des Bildschirms, ohne Fokus und ohne Taskleiste, damit
// es nicht über dem liegt, woran man gerade arbeitet. PRSM_TEST_SHOW=1 zeigt es zum Zuschauen.
const backgroundWindow = !!testUserData && process.env.PRSM_TEST_SHOW !== '1';
// sonst hielte Chromium das Fenster außerhalb des Bildschirms für verdeckt und zeichnete es nicht mehr
if (backgroundWindow) app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

protocol.registerSchemesAsPrivileged([
  { scheme: 'ckfile', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  // HTML pages in a PRSM tab (views.ts); standard + secure: own origin with localStorage
  { scheme: VIEW_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

let mainWindow: BrowserWindow | null = null;
let store: Store;
let pendingOpen: string | null = null;

const target = (): WebContents | null => (mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null);
const control = new ControlServer(target);
const ptys = new PtyManager(target, () => ({
  env: { ...control.env(), PRSM_NODE: process.execPath, PRSM_CLI: cliPath(app.getAppPath()) },
  binDir: binDir(app.getAppPath()),
}));
const watcher = new FileWatcher(target);
const views = new ViewServer(target);
const stt = new SpeechToText(target);
const skills = new SkillLibrary(join(app.getPath('userData'), 'skills'), join(app.getPath('userData'), 'prsm-skills.json'));

/** Notifications that are showing: without a reference Electron would forget their click handler */
const notifications = new Set<Notification>();
/** Tests (PRSM_USER_DATA) show no notifications on the user's desktop; the smoke test reads them here. */
const testNotifications: { title: string; body: string }[] = [];
(globalThis as { prsmTestNotifications?: typeof testNotifications }).prsmTestNotifications = testNotifications;

/** Pages in a web view may load themselves, other pages of PRSM's views and local dev servers. */
const LOCAL_URL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i;
const frameUrlAllowed = (url: string): boolean => url.startsWith(`${VIEW_SCHEME}:`) || LOCAL_URL.test(url) || /^(about|blob):/i.test(url);

/** Sucht in den Startargumenten nach einem Ordner, der als Projekt geöffnet werden soll. */
function folderFromArgs(argv: string[]): string | null {
  for (let i = argv.length - 1; i >= 1; i--) {
    const arg = argv[i]!;
    if (arg.startsWith('-')) continue;
    try {
      const full = normalizePath(arg);
      if (samePath(full, app.getAppPath())) continue;
      if (existsSync(full) && statSync(full).isDirectory()) return full;
    } catch {
      // kein Pfad
    }
  }
  return null;
}

function openFolder(folder: string): void {
  const project = store.addProject(folder);
  const wc = target();
  if (wc && !wc.isLoading()) wc.send('open-project', project.id);
  else pendingOpen = project.id;
}

function createWindow(): void {
  const saved = store.windowBounds;
  let bounds: { x?: number; y?: number; width: number; height: number } = { width: 1400, height: 900 };
  if (saved) {
    const visible = screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      return saved.x !== undefined && saved.y !== undefined && saved.x < a.x + a.width && saved.x + 100 > a.x && saved.y >= a.y - 20 && saved.y < a.y + a.height;
    });
    bounds = visible ? saved : { width: saved.width, height: saved.height };
  }
  if (backgroundWindow) bounds = { x: -20000, y: -20000, width: 1400, height: 900 };

  // own title bar: on Windows and Linux with Electron's window buttons on the right, on the Mac
  // with the three traffic lights on the left, vertically centered in the bar
  const titleBar: BrowserWindowConstructorOptions = IS_MAC
    ? { titleBarStyle: 'hidden', trafficLightPosition: { x: 14, y: 11 } }
    : { titleBarStyle: 'hidden', titleBarOverlay: { color: '#15171c', symbolColor: '#d7dae0', height: TITLEBAR_HEIGHT } };

  mainWindow = new BrowserWindow({
    ...bounds,
    skipTaskbar: backgroundWindow,
    minWidth: 800,
    minHeight: 500,
    show: false,
    title: 'PRSM',
    backgroundColor: '#15171c',
    icon: IS_MAC ? undefined : iconPath(),
    autoHideMenuBar: true,
    ...titleBar,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      // im Hintergrund nicht drosseln, sonst stehen Terminal und Animationen im Test still
      backgroundThrottling: !backgroundWindow,
    },
  });
  if (!IS_MAC) mainWindow.setMenu(null);
  if (saved?.maximized && !backgroundWindow) mainWindow.maximize();
  mainWindow.once('ready-to-show', () => (backgroundWindow ? mainWindow?.showInactive() : mainWindow?.show()));

  const wc = mainWindow.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (event, url) => {
    if (process.env.ELECTRON_RENDERER_URL && url.startsWith(process.env.ELECTRON_RENDERER_URL)) return;
    event.preventDefault();
    if (/^https?:/i.test(url)) void shell.openExternal(url);
  });
  // console errors of pages in web views, for agents (prsm view errors); a new page starts a new list
  wc.on('console-message', (details) => {
    const frame = details.frame;
    if (!frame?.parent || !frameUrlAllowed(frame.url)) return;
    views.frameConsole(frame.url, details.level, details.message, details.sourceId, details.lineNumber);
  });
  wc.on('did-frame-navigate', (_event, url, _code, _status, isMainFrame) => {
    if (!isMainFrame && frameUrlAllowed(url)) views.frameLoaded(url);
  });
  // links in a web view to the outside open in the browser
  wc.on('will-frame-navigate', (details) => {
    if (details.isMainFrame || frameUrlAllowed(details.url)) return;
    details.preventDefault();
    if (/^https?:/i.test(details.url)) void shell.openExternal(details.url);
  });
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    // developer tools: F12, Ctrl+Shift+I or ⌥⌘I on the Mac (input.code: there ⌥ changes input.key)
    const devtools = input.key === 'F12' || (IS_MAC ? input.meta && input.alt : input.control && input.shift) && input.code === 'KeyI';
    const mod = IS_MAC ? input.meta : input.control;
    if (devtools) {
      wc.toggleDevTools();
      event.preventDefault();
    } else if (mod && !input.shift && input.code === 'KeyR' && process.env.ELECTRON_RENDERER_URL) {
      wc.reload();
      event.preventDefault();
    }
  });
  wc.on('did-finish-load', () => {
    // Nach einem Neuladen gehören die alten Terminals zu niemandem mehr
    ptys.killAll();
    watcher.closeAll();
  });

  const saveBounds = (): void => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const maximized = mainWindow.isMaximized();
    const b = mainWindow.getNormalBounds();
    store.setWindowBounds({ x: b.x, y: b.y, width: b.width, height: b.height, maximized });
  };
  mainWindow.on('resize', saveBounds);
  mainWindow.on('move', saveBounds);
  mainWindow.on('maximize', saveBounds);
  mainWindow.on('unmaximize', saveBounds);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  // vor dem Schließen den Arbeitsstand sichern und ggf. nachfragen
  guardClose(mainWindow);

  if (process.env.ELECTRON_RENDERER_URL) void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
}

function registerIpc(): void {
  ipcMain.handle('projects:get', () => store.projects);
  ipcMain.handle('projects:add', (_e, path: string) => {
    try {
      if (!statSync(path).isDirectory()) return null;
    } catch {
      return null;
    }
    return store.addProject(path);
  });
  ipcMain.handle('projects:pick', async () => {
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, { title: 'Choose project folder', properties: ['openDirectory'] })
      : await dialog.showOpenDialog({ title: 'Choose project folder', properties: ['openDirectory'] });
    const folder = result.filePaths[0];
    return result.canceled || !folder ? null : store.addProject(folder);
  });
  ipcMain.handle('projects:update', (_e, id: string, patch: ProjectPatch) => store.updateProject(id, patch));
  ipcMain.handle('projects:touch', (_e, id: string) => store.touchProject(id));
  ipcMain.handle('projects:remove', (_e, id: string) => store.removeProject(id));
  ipcMain.handle('commands:save', (_e, projectId: string, cmd: SavedCommand) => store.saveCommand(projectId, cmd));
  ipcMain.handle('commands:delete', (_e, projectId: string, commandId: string) => store.deleteCommand(projectId, commandId));
  ipcMain.handle('history:record', (_e, projectId: string, entry: { command: string; cwd: string; ok: boolean }) =>
    store.recordHistory(projectId, entry),
  );
  ipcMain.handle('history:result', (_e, projectId: string, entry: { command: string; cwd: string; ok: boolean }) =>
    store.setHistoryResult(projectId, entry),
  );
  ipcMain.handle('history:forget', (_e, projectId: string, command: string) => store.forgetHistory(projectId, command));
  ipcMain.handle('open:take', () => {
    const id = pendingOpen;
    pendingOpen = null;
    return id;
  });
  ipcMain.handle('session:load', () => loadSession());
  ipcMain.handle('session:save', (_e, json: string) => saveSession(json));
  ipcMain.on('app:close-answer', (_e, answer: string) => answerClose(answer));

  ipcMain.handle('pty:create', (_e, opts: PtyCreateOptions) => ptys.create(opts));
  ipcMain.on('pty:write', (_e, id: string, data: string) => ptys.write(id, data));
  ipcMain.on('pty:resize', (_e, id: string, cols: number, rows: number) => ptys.resize(id, cols, rows));
  ipcMain.on('pty:kill', (_e, id: string) => ptys.kill(id));

  ipcMain.handle('fs:list', (_e, dir: string) => listDir(dir));
  ipcMain.handle('fs:read', (_e, path: string) => readTextFile(path));
  ipcMain.handle('fs:write', (_e, path: string, text: string) => writeTextFile(path, text));
  ipcMain.handle('fs:watch', (_e, path: string) => watcher.watch(path));
  ipcMain.handle('fs:unwatch', (_e, path: string) => watcher.unwatch(path));
  ipcMain.handle('fs:scripts', (_e, projectPath: string) => packageScripts(projectPath));
  ipcMain.on('shell:reveal', (_e, path: string) => shell.showItemInFolder(path));
  ipcMain.on('shell:open', (_e, path: string) => void shell.openPath(path));
  ipcMain.on('shell:external', (_e, url: string) => {
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url);
  });

  ipcMain.handle('git:status', (_e, cwd: string) => gitStatus(cwd));
  ipcMain.handle('git:log', (_e, cwd: string, limit: number) => gitLog(cwd, limit));
  ipcMain.handle('git:diff', (_e, cwd: string, file: string, untracked: boolean) => gitDiff(cwd, file, untracked));
  ipcMain.handle('git:show', (_e, cwd: string, hash: string) => gitShow(cwd, hash));
  ipcMain.handle('git:details', (_e, cwd: string, hash: string) => gitCommitDetails(cwd, hash));
  ipcMain.handle('git:commit-file-diff', (_e, cwd: string, hash: string, parent: string, file: GitChangedFile) =>
    gitCommitFileDiff(cwd, hash, parent, file),
  );

  ipcMain.handle('clipboard:read', () => clipboard.readText());
  ipcMain.handle('clipboard:image', async () => {
    if (!(await clipboard.has('image/png'))) return null;
    for (const item of await clipboard.read()) {
      if (!item.types.includes('image/png')) continue;
      const blob = await item.getType('image/png');
      return savePastedImage(Buffer.from(await blob.arrayBuffer()));
    }
    return null;
  });
  ipcMain.on('clipboard:write', (_e, text: string) => clipboard.writeText(text));

  ipcMain.handle('stt:status', () => stt.status());
  ipcMain.handle('stt:setup', () => stt.setup());
  ipcMain.on('stt:warmup', () => stt.warmup());
  ipcMain.handle('stt:transcribe', (_e, samples: Float32Array) => stt.transcribe(samples));

  ipcMain.handle('setup:explorer', () => setupExplorerMenu());
  ipcMain.handle('setup:shortcuts', () => setupShortcuts());
  ipcMain.on('control:response', (_e, id: number, response: ControlResponse) => control.answer(id, response));
  ipcMain.handle('agent:setup', () => ({ cli: cliPath(app.getAppPath()), skill: skillDir(app.getAppPath()) }));

  ipcMain.handle('view:open', (_e, path: string, projectPath: string, accent: string) => views.open(path, projectPath, accent));
  ipcMain.on('view:release', (_e, path: string) => views.release(path));
  ipcMain.handle('view:save', (_e, origin: string, pathname: string, name: string, json: string) => views.save(origin, pathname, name, json));
  ipcMain.handle('view:load', (_e, origin: string, pathname: string, name: string) => views.load(origin, pathname, name));
  ipcMain.handle('view:download', (_e, origin: string, pathname: string, filename: string, bytes: Uint8Array) =>
    views.download(origin, pathname, filename, bytes),
  );
  ipcMain.handle('view:problems', (_e, target: string) => views.problems(target));
  ipcMain.handle('view:capture', async (_e, target: string, projectPath: string, accent: string, opts: CaptureOptions) => {
    const clamp = (v: unknown, min: number, max: number, fallback: number): number =>
      typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(max, Math.max(min, v))) : fallback;
    const shot = await views.capture(target, projectPath, accent, {
      width: clamp(opts.width, 200, 4000, 1280),
      height: clamp(opts.height, 200, 4000, 800),
      full: opts.full === true,
      wait: clamp(opts.wait, 0, 10000, 500),
      preload: join(__dirname, '../preload/view.js'),
    });
    return { path: await saveImage(shot.png, 'screenshot'), width: shot.width, height: shot.height, problems: shot.problems };
  });
  // window.prsm of pages in PRSM's own windows (screenshots): reads, but never writes
  ipcMain.handle('view:bridge', (e, type: string, data: { path?: unknown; name?: unknown }) => {
    const origin = originOf(e.senderFrame?.url ?? '');
    if (type === 'load' && origin.startsWith(`${VIEW_SCHEME}:`)) return views.load(origin, String(data?.path ?? '/'), String(data?.name ?? ''));
    return null;
  });

  ipcMain.on('app:notify', (_e, title: string, body: string, tag: string) => {
    if (testUserData) {
      testNotifications.push({ title: String(title), body: String(body) });
      return;
    }
    if (!Notification.isSupported()) return;
    const n = new Notification({ title: String(title), body: String(body), icon: iconPath() });
    notifications.add(n);
    n.on('click', () => {
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
      target()?.send('app:notification-click', tag);
    });
    n.on('close', () => notifications.delete(n));
    n.show();
  });

  ipcMain.handle('skills:overview', (_e, projectPath: string) => skills.overview(projectPath));
  ipcMain.handle('skills:action', (_e, action: SkillAction) => skills.action(action));
  ipcMain.handle('skills:pick-folder', async () => {
    const options = { title: 'Import skills: a skill folder or a folder of skills', properties: ['openDirectory' as const] };
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  ipcMain.on('window:titlebar', (_e, color: string, symbolColor: string) => {
    // the Mac has no colored window buttons
    if (!mainWindow || IS_MAC || !/^#[0-9a-f]{6}$/i.test(color) || !/^#[0-9a-f]{6}$/i.test(symbolColor)) return;
    mainWindow.setTitleBarOverlay({ color, symbolColor, height: TITLEBAR_HEIGHT });
  });
}

app.on('second-instance', (_event, argv) => {
  const folder = folderFromArgs(argv);
  if (folder) openFolder(folder);
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

void app.whenReady().then(() => {
  store = new Store(testUserData ? undefined : join(app.getPath('appData'), 'cockpit', 'cockpit-state.json'));
  store.onChange((projects) => target()?.send('projects:changed', projects));

  // Lokale Bilder in Markdown-Dateien: ckfile://local/C:/pfad/bild.png
  protocol.handle('ckfile', (request) => {
    const url = new URL(request.url);
    const filePath = decodeURIComponent(url.pathname.replace(/^\//, ''));
    return net.fetch(pathToFileURL(filePath).toString());
  });
  protocol.handle(VIEW_SCHEME, (request) => views.handle(request));
  // Dev servers that forbid being shown in a frame (X-Frame-Options, CSP frame-ancestors) still show up in a web view
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (details.resourceType !== 'subFrame' || !LOCAL_URL.test(details.url) || !details.responseHeaders) return callback({});
    const headers = { ...details.responseHeaders };
    for (const key of Object.keys(headers)) {
      const name = key.toLowerCase();
      if (name === 'x-frame-options') delete headers[key];
      else if (name === 'content-security-policy') headers[key] = headers[key]!.map((v) => v.replace(/frame-ancestors[^;]*;?/gi, ''));
    }
    callback({ responseHeaders: headers });
  });
  control.start();

  registerIpc();
  if (IS_MAC) {
    setupMacMenu();
    // without an app bundle the Dock would show the Electron icon
    const icon = iconPath();
    if (icon) app.dock?.setIcon(icon);
  }
  const folder = folderFromArgs(process.argv);
  if (folder) pendingOpen = store.addProject(folder).id;
  createWindow();
  // Spracherkennung schon mal laden (nur wenn eingerichtet): Das erste Diktat ist dann sofort da
  setTimeout(() => stt.warmup(), 5000);
});

// Erst aufräumen, wenn das Fenster wirklich zu ist: Vorher sichert der Renderer
// noch die laufenden Terminals, und der Nutzer kann das Schließen abbrechen.
app.on('will-quit', () => {
  ptys.killAll();
  watcher.closeAll();
  views.closeAll();
  control.stop();
  stt.stop();
  store?.flush();
});

app.on('window-all-closed', () => app.quit());
