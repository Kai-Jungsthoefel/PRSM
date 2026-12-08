export interface SavedCommand {
  id: string;
  name: string;
  command: string;
  /** Unterordner relativ zum Projekt; leer = Projektwurzel */
  cwd: string;
}

export interface HistoryEntry {
  command: string;
  /** absoluter Ordner, in dem der Befehl lief */
  cwd: string;
  lastRun: number;
  count: number;
  ok: boolean;
}

export interface Project {
  id: string;
  name: string;
  path: string;
  color: string;
  pinned: boolean;
  lastOpened: number;
  commands: SavedCommand[];
  history: HistoryEntry[];
}

export interface DirEntry {
  name: string;
  path: string;
  isDir: boolean;
}

export interface GitFile {
  path: string;
  /** Status im Index (gestaged), z. B. M, A, D, R, ? */
  index: string;
  /** Status im Arbeitsverzeichnis */
  work: string;
}

export interface GitStatus {
  isRepo: boolean;
  branch: string;
  upstream: string;
  ahead: number;
  behind: number;
  /** Pfade relativ zum Repository-Ordner, mit „/“ */
  files: GitFile[];
  /** Der abgefragte Ordner relativ zum Repository-Ordner, z. B. "web/"; leer, wenn es der Repository-Ordner selbst ist */
  prefix: string;
}

export interface GitRef {
  /** head = der aktuell ausgecheckte Branch (bzw. losgelöster HEAD) */
  kind: 'head' | 'branch' | 'remote' | 'tag';
  name: string;
}

export interface GitCommit {
  hash: string;
  short: string;
  parents: string[];
  refs: GitRef[];
  subject: string;
  author: string;
  email: string;
  /** Unix-Zeit in Sekunden */
  time: number;
}

export interface GitChangedFile {
  /** A, M, D, R, C, T … */
  status: string;
  path: string;
  oldPath?: string;
}

export interface GitCommitDetails {
  hash: string;
  parents: string[];
  author: string;
  email: string;
  date: string;
  subject: string;
  body: string;
  files: GitChangedFile[];
}

export type FileContent =
  | { kind: 'text'; text: string; eol: '\n' | '\r\n' }
  | { kind: 'binary' }
  | { kind: 'too-large'; size: number }
  | { kind: 'missing' };

/** The shell of a terminal; decides e.g. how a command changes into another folder. */
export type ShellKind = 'pwsh' | 'bash' | 'zsh';

/** Answer to ptyCreate */
export interface PtyInfo {
  shell: ShellKind;
}

export interface PtyCreateOptions {
  id: string;
  cwd: string;
  cols: number;
  rows: number;
  /** Inhalt vom letzten Mal; die Shell gibt ihn vor dem ersten Prompt abgeblendet aus */
  restore?: string;
}

export type ProjectPatch = Partial<Pick<Project, 'name' | 'color' | 'pinned'>>;

/** Answer of the window to a request of the control server (src/main/control.ts) */
export type ControlResponse = { ok: true; result: unknown } | { ok: false; error: string };

/** A console error or missing file of a page in a web view */
export interface ViewProblem {
  level: 'error' | 'warning';
  message: string;
  /** file and line, or the missing file */
  source?: string;
  time: number;
}

/** Screenshot of a page for an agent */
export interface ViewCapture {
  /** PNG in PRSM's image folder */
  path: string;
  width: number;
  height: number;
  /** console errors and missing files while loading */
  problems: ViewProblem[];
}

export interface CaptureOptions {
  width: number;
  height: number;
  /** the whole page instead of the visible part */
  full: boolean;
  /** milliseconds to wait after loading */
  wait: number;
}

/** A skill: a folder with SKILL.md (Agent Skills format) */
export interface SkillInfo {
  /** folder name */
  name: string;
  /** from the frontmatter of SKILL.md */
  description: string;
  /** the folder */
  path: string;
}

export interface LibrarySkill extends SkillInfo {
  /** in the project: missing, the same as in the library, or different */
  project: 'missing' | 'same' | 'differs';
}

export interface SkillsOverview {
  /** the library folder */
  libraryDir: string;
  /** folders in a project the skills are copied to, e.g. ".claude/skills" */
  targets: string[];
  library: LibrarySkill[];
  /** skills in the project that are not in the library */
  projectOnly: (SkillInfo & { target: string })[];
}

export type SkillAction =
  | { kind: 'add' | 'remove' | 'update' | 'save'; name: string; projectPath: string }
  | { kind: 'import'; path: string }
  | { kind: 'create'; name: string; description: string }
  | { kind: 'delete'; name: string }
  | { kind: 'targets'; targets: string[] };

/** Where PRSM's command line and skill are, for the setup prompt */
export interface AgentSetup {
  /** src/main/cli.ts, built */
  cli: string;
  /** resources/agent/skills/prsm */
  skill: string;
}

/** Lokale Spracherkennung (Parakeet über whisper.node) */
export interface SttStatus {
  /** das Modell liegt bereit */
  installed: boolean;
  /** die Einrichtung läuft gerade */
  installing: boolean;
  /** worauf die Erkennung läuft, z. B. „Grafikkarte (Vulkan)“; leer, solange sie nicht geladen ist */
  backend: string;
}

export interface SttProgress {
  /** heruntergeladene Bytes des Modells */
  received: number;
  total: number;
}

export interface PrsmApi {
  getProjects(): Promise<Project[]>;
  onProjectsChanged(cb: (projects: Project[]) => void): () => void;
  addProject(path: string): Promise<Project | null>;
  pickProjectFolder(): Promise<Project | null>;
  updateProject(id: string, patch: ProjectPatch): Promise<void>;
  touchProject(id: string): Promise<void>;
  removeProject(id: string): Promise<void>;
  saveCommand(projectId: string, cmd: SavedCommand): Promise<void>;
  deleteCommand(projectId: string, commandId: string): Promise<void>;
  recordHistory(projectId: string, entry: { command: string; cwd: string; ok: boolean }): Promise<void>;
  /** Result of a command that recordHistory already entered when it started */
  setHistoryResult(projectId: string, entry: { command: string; cwd: string; ok: boolean }): Promise<void>;
  forgetHistory(projectId: string, command: string): Promise<void>;
  /** Projekt, das beim Start per Kommandozeile/Explorer übergeben wurde */
  takeOpenRequest(): Promise<string | null>;
  onOpenProject(cb: (projectId: string) => void): () => void;

  /** Arbeitsstand vom letzten Mal als JSON (prsm-session.json); null beim ersten Start */
  sessionLoad(): Promise<string | null>;
  sessionSave(json: string): Promise<void>;
  /** Das Fenster soll zugehen: Arbeitsstand sichern, ggf. nachfragen, dann answerClose aufrufen. */
  onCloseRequest(cb: () => void): () => void;
  /** wait = Rückfrage läuft, close = jetzt schließen, stay = offen bleiben */
  answerClose(answer: 'wait' | 'close' | 'stay'): void;

  /** null if the terminal already exists */
  ptyCreate(opts: PtyCreateOptions): Promise<PtyInfo | null>;
  ptyWrite(id: string, data: string): void;
  ptyResize(id: string, cols: number, rows: number): void;
  ptyKill(id: string): void;
  onPtyData(cb: (id: string, data: string) => void): () => void;
  onPtyExit(cb: (id: string, exitCode: number) => void): () => void;

  listDir(path: string): Promise<DirEntry[]>;
  readFile(path: string): Promise<FileContent>;
  writeFile(path: string, text: string): Promise<void>;
  watchFile(path: string): Promise<void>;
  unwatchFile(path: string): Promise<void>;
  onFileChanged(cb: (path: string) => void): () => void;
  packageScripts(projectPath: string): Promise<Record<string, string>>;
  revealInExplorer(path: string): void;
  openWithDefaultApp(path: string): void;
  openExternal(url: string): void;

  gitStatus(path: string): Promise<GitStatus>;
  gitLog(path: string, limit: number): Promise<GitCommit[]>;
  gitDiff(path: string, file: string, untracked: boolean): Promise<string>;
  gitShow(path: string, hash: string): Promise<string>;
  gitCommitDetails(path: string, hash: string): Promise<GitCommitDetails | null>;
  gitCommitFileDiff(path: string, hash: string, parent: string, file: GitChangedFile): Promise<string>;

  clipboardRead(): Promise<string>;
  /** Legt ein Bild aus der Zwischenablage als PNG ab und gibt den Pfad zurück; null, wenn keins drin ist. */
  clipboardImage(): Promise<string | null>;
  clipboardWrite(text: string): void;
  pathForFile(file: File): string;
  /** Betriebssystem wie process.platform: win32, darwin, linux */
  readonly platform: string;

  sttStatus(): Promise<SttStatus>;
  /** Lädt das Spracherkennungsmodell herunter (einmalig, ca. 670 MB). */
  sttSetup(): Promise<void>;
  onSttProgress(cb: (progress: SttProgress) => void): () => void;
  /** Startet die Spracherkennung vorab, damit das Modell geladen ist, wenn die Aufnahme endet. */
  sttWarmup(): void;
  /** Wandelt eine Aufnahme (16 kHz mono, Samples von -1 bis 1) in Text um. */
  sttTranscribe(samples: Float32Array): Promise<string>;

  /** Windows only: “Open in PRSM” in the right-click menu of folders */
  setupExplorerMenu(): Promise<string>;
  /** Windows: shortcuts in the Start menu and on the desktop; Linux: entry in the application menu */
  setupShortcuts(): Promise<string>;
  /** Colors the window buttons (title bar) to match the active project; no effect on the Mac. */
  setTitleBarColor(background: string, symbols: string): void;

  /** Requests of agents (`prsm`, MCP) through the control server; answer each with controlRespond. */
  onControlRequest(cb: (id: number, method: string, params: Record<string, unknown>) => void): () => void;
  controlRespond(id: number, response: ControlResponse): void;
  agentSetup(): Promise<AgentSetup>;

  /** Registers an HTML file for a web view and returns its prsm-view:// URL; webViewRelease gives it up. */
  webViewOpen(path: string, projectPath: string, accent: string): Promise<string>;
  webViewRelease(path: string): void;
  /** Hosts of pages whose files changed: reload them */
  onWebViewChanged(cb: (hosts: string[]) => void): () => void;
  /** window.prsm.save of a page: origin of the page, its path, name without .json, JSON text */
  webViewSave(origin: string, pathname: string, name: string, json: string): Promise<void>;
  /** window.prsm.load of a page: JSON text or null */
  webViewLoad(origin: string, pathname: string, name: string): Promise<string | null>;
  /** A download of a page; lands next to it. Returns the path. */
  webViewDownload(origin: string, pathname: string, filename: string, bytes: Uint8Array): Promise<string>;
  /** Console errors and missing files of a page (file path) or dev server (URL) since it last loaded */
  webViewProblems(target: string): Promise<{ loadedAt: number | null; problems: ViewProblem[] }>;
  /** Screenshot of a page or dev server in a window that is never shown */
  webViewCapture(target: string, projectPath: string, accent: string, opts: CaptureOptions): Promise<ViewCapture>;

  /** Desktop notification; a click on it brings the window to the front and calls onNotificationClick with `tag`. */
  notify(title: string, body: string, tag: string): void;
  onNotificationClick(cb: (tag: string) => void): () => void;

  /** The skill library and the skills of a project */
  skillsOverview(projectPath: string): Promise<SkillsOverview>;
  /** Returns the SKILL.md of a new skill (create), otherwise null */
  skillsAction(action: SkillAction): Promise<string | null>;
  /** Folder dialog for importing a skill; null if cancelled */
  skillsPickFolder(): Promise<string | null>;
}

export const PROJECT_COLORS: { name: string; value: string }[] = [
  { name: 'Blue', value: '#4c8dff' },
  { name: 'Green', value: '#3fb96b' },
  { name: 'Orange', value: '#f08a3c' },
  { name: 'Purple', value: '#a371f7' },
  { name: 'Red', value: '#e5534b' },
  { name: 'Teal', value: '#2fbfc9' },
  { name: 'Yellow', value: '#d9b02a' },
  { name: 'Pink', value: '#e1609f' },
];
