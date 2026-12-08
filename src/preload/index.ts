import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import type { PrsmApi } from '../shared/types';

function listen<T extends unknown[]>(channel: string, cb: (...args: T) => void): () => void {
  const handler = (_e: IpcRendererEvent, ...args: unknown[]): void => cb(...(args as T));
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const api: PrsmApi = {
  getProjects: () => ipcRenderer.invoke('projects:get'),
  onProjectsChanged: (cb) => listen('projects:changed', cb),
  addProject: (path) => ipcRenderer.invoke('projects:add', path),
  pickProjectFolder: () => ipcRenderer.invoke('projects:pick'),
  updateProject: (id, patch) => ipcRenderer.invoke('projects:update', id, patch),
  touchProject: (id) => ipcRenderer.invoke('projects:touch', id),
  removeProject: (id) => ipcRenderer.invoke('projects:remove', id),
  saveCommand: (projectId, cmd) => ipcRenderer.invoke('commands:save', projectId, cmd),
  deleteCommand: (projectId, commandId) => ipcRenderer.invoke('commands:delete', projectId, commandId),
  recordHistory: (projectId, entry) => ipcRenderer.invoke('history:record', projectId, entry),
  setHistoryResult: (projectId, entry) => ipcRenderer.invoke('history:result', projectId, entry),
  forgetHistory: (projectId, command) => ipcRenderer.invoke('history:forget', projectId, command),
  takeOpenRequest: () => ipcRenderer.invoke('open:take'),
  onOpenProject: (cb) => listen('open-project', cb),
  sessionLoad: () => ipcRenderer.invoke('session:load'),
  sessionSave: (json) => ipcRenderer.invoke('session:save', json),
  onCloseRequest: (cb) => listen('app:close-request', cb),
  answerClose: (answer) => ipcRenderer.send('app:close-answer', answer),

  ptyCreate: (opts) => ipcRenderer.invoke('pty:create', opts),
  ptyWrite: (id, data) => ipcRenderer.send('pty:write', id, data),
  ptyResize: (id, cols, rows) => ipcRenderer.send('pty:resize', id, cols, rows),
  ptyKill: (id) => ipcRenderer.send('pty:kill', id),
  onPtyData: (cb) => listen('pty:data', cb),
  onPtyExit: (cb) => listen('pty:exit', cb),

  listDir: (path) => ipcRenderer.invoke('fs:list', path),
  readFile: (path) => ipcRenderer.invoke('fs:read', path),
  writeFile: (path, text) => ipcRenderer.invoke('fs:write', path, text),
  watchFile: (path) => ipcRenderer.invoke('fs:watch', path),
  unwatchFile: (path) => ipcRenderer.invoke('fs:unwatch', path),
  onFileChanged: (cb) => listen('fs:changed', cb),
  packageScripts: (projectPath) => ipcRenderer.invoke('fs:scripts', projectPath),
  revealInExplorer: (path) => ipcRenderer.send('shell:reveal', path),
  openWithDefaultApp: (path) => ipcRenderer.send('shell:open', path),
  openExternal: (url) => ipcRenderer.send('shell:external', url),

  gitStatus: (path) => ipcRenderer.invoke('git:status', path),
  gitLog: (path, limit) => ipcRenderer.invoke('git:log', path, limit),
  gitDiff: (path, file, untracked) => ipcRenderer.invoke('git:diff', path, file, untracked),
  gitShow: (path, hash) => ipcRenderer.invoke('git:show', path, hash),
  gitCommitDetails: (path, hash) => ipcRenderer.invoke('git:details', path, hash),
  gitCommitFileDiff: (path, hash, parent, file) => ipcRenderer.invoke('git:commit-file-diff', path, hash, parent, file),

  clipboardRead: () => ipcRenderer.invoke('clipboard:read'),
  clipboardImage: () => ipcRenderer.invoke('clipboard:image'),
  clipboardWrite: (text) => ipcRenderer.send('clipboard:write', text),
  pathForFile: (file) => webUtils.getPathForFile(file),
  platform: process.platform,

  sttStatus: () => ipcRenderer.invoke('stt:status'),
  sttSetup: () => ipcRenderer.invoke('stt:setup'),
  onSttProgress: (cb) => listen('stt:progress', cb),
  sttWarmup: () => ipcRenderer.send('stt:warmup'),
  sttTranscribe: (samples) => ipcRenderer.invoke('stt:transcribe', samples),

  setupExplorerMenu: () => ipcRenderer.invoke('setup:explorer'),
  setupShortcuts: () => ipcRenderer.invoke('setup:shortcuts'),
  setTitleBarColor: (background, symbols) => ipcRenderer.send('window:titlebar', background, symbols),

  onControlRequest: (cb) => listen('control:request', cb),
  controlRespond: (id, response) => ipcRenderer.send('control:response', id, response),
  agentSetup: () => ipcRenderer.invoke('agent:setup'),

  webViewOpen: (path, projectPath, accent) => ipcRenderer.invoke('view:open', path, projectPath, accent),
  webViewRelease: (path) => ipcRenderer.send('view:release', path),
  onWebViewChanged: (cb) => listen('view:changed', cb),
  webViewSave: (origin, pathname, name, json) => ipcRenderer.invoke('view:save', origin, pathname, name, json),
  webViewLoad: (origin, pathname, name) => ipcRenderer.invoke('view:load', origin, pathname, name),
  webViewDownload: (origin, pathname, filename, bytes) => ipcRenderer.invoke('view:download', origin, pathname, filename, bytes),
  webViewProblems: (target) => ipcRenderer.invoke('view:problems', target),
  webViewCapture: (target, projectPath, accent, opts) => ipcRenderer.invoke('view:capture', target, projectPath, accent, opts),

  notify: (title, body, tag) => ipcRenderer.send('app:notify', title, body, tag),
  onNotificationClick: (cb) => listen('app:notification-click', cb),

  skillsOverview: (projectPath) => ipcRenderer.invoke('skills:overview', projectPath),
  skillsAction: (action) => ipcRenderer.invoke('skills:action', action),
  skillsPickFolder: () => ipcRenderer.invoke('skills:pick-folder'),
};

contextBridge.exposeInMainWorld('prsm', api);
