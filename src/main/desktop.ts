import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { app, Menu, shell } from 'electron';

/**
 * Integration with the operating system: icon, Explorer right-click and shortcuts (Windows),
 * application menu entry with “Open with” for folders (Linux), menu bar (macOS).
 * macOS still lacks an app bundle; until then the ⚙ menu offers none of this there.
 */

export const APP_ID = 'dev.prsm.app';

/** Window and Dock icon: .ico on Windows, .png elsewhere */
export function iconPath(): string | undefined {
  const file = join(app.getAppPath(), 'resources', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  return existsSync(file) ? file : undefined;
}

function regAdd(key: string, value: string | null, data: string): Promise<void> {
  const args = ['add', key, ...(value === null ? ['/ve'] : ['/v', value]), '/d', data, '/f'];
  return new Promise((resolve, reject) => {
    execFile('reg.exe', args, { windowsHide: true }, (err, _out, stderr) => (err ? reject(new Error(stderr || err.message)) : resolve()));
  });
}

/** Windows: “Open in PRSM” in the right-click menu of every folder. */
export async function setupExplorerMenu(): Promise<string> {
  if (process.platform !== 'win32') throw new Error('This is only available on Windows.');
  const exe = process.execPath;
  const appPath = app.getAppPath();
  const icon = iconPath() ?? exe;
  for (const base of ['HKCU\\Software\\Classes\\Directory\\shell\\PRSM', 'HKCU\\Software\\Classes\\Directory\\Background\\shell\\PRSM']) {
    await regAdd(base, null, 'Open in PRSM');
    await regAdd(base, 'Icon', icon);
    await regAdd(base + '\\command', null, `"${exe}" "${appPath}" "%V"`);
  }
  return 'Right-click a folder (or inside a folder) → “Show more options” → “Open in PRSM”.';
}

/** Windows: shortcuts in the Start menu and on the desktop. Linux: entry in the application menu. */
export function setupShortcuts(): string {
  if (process.platform === 'linux') return setupDesktopEntry();
  if (process.platform !== 'win32') throw new Error('This is not available on this system yet.');
  const options = {
    target: process.execPath,
    args: `"${app.getAppPath()}"`,
    description: 'PRSM – terminals, commands, files and Git per project',
    icon: iconPath() ?? process.execPath,
    iconIndex: 0,
    appUserModelId: APP_ID,
  };
  const places = [
    join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'PRSM.lnk'),
    join(app.getPath('desktop'), 'PRSM.lnk'),
  ];
  for (const place of places) shell.writeShortcutLink(place, 'create', options);
  return 'Created shortcuts in the Start menu and on the desktop. To pin it: Start menu → PRSM → Pin to taskbar.';
}

/**
 * One argument for Exec= in a .desktop file: in "…", with " ` $ \ escaped by a backslash. Then the
 * rule for strings applies as well (\ becomes \\), and % becomes %%.
 */
export function desktopExecArg(arg: string): string {
  const quoted = '"' + arg.replace(/[\\"`$]/g, (c) => '\\' + c) + '"';
  return quoted.replace(/\\/g, '\\\\').replace(/%/g, '%%');
}

/** Linux: ~/.local/share/applications/prsm.desktop. MimeType=inode/directory adds “Open with” for folders. */
function setupDesktopEntry(): string {
  const dir = join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'applications');
  mkdirSync(dir, { recursive: true });
  const icon = iconPath();
  const lines = [
    '[Desktop Entry]',
    'Type=Application',
    'Name=PRSM',
    'Comment=Terminals, commands, files and Git per project',
    `Exec=${desktopExecArg(process.execPath)} ${desktopExecArg(app.getAppPath())} %F`,
    ...(icon ? [`Icon=${icon.replace(/\\/g, '\\\\')}`] : []),
    'Terminal=false',
    'Categories=Development;',
    'MimeType=inode/directory;',
    'StartupNotify=true',
  ];
  writeFileSync(join(dir, 'prsm.desktop'), lines.join('\n') + '\n', 'utf8');
  // so “Open with” knows the new entry right away; without the tool it works after the next login
  execFile('update-desktop-database', [dir], () => {});
  return 'PRSM is now in the application menu. To open a folder as a project, use “Open with …” → PRSM in your file manager.';
}

/**
 * macOS: our own menu bar instead of Electron's. Without the Edit menu, Cmd+C, Cmd+V etc. don't work
 * in text fields; without a View menu, Cmd+R can't reload the UI (that would end all terminals).
 */
export function setupMacMenu(): void {
  app.setAboutPanelOptions({ applicationName: 'PRSM', applicationVersion: app.getVersion() });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'PRSM',
        submenu: [
          { role: 'about', label: 'About PRSM' },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { role: 'hide', label: 'Hide PRSM' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit', label: 'Quit PRSM' },
        ],
      },
      { role: 'editMenu' },
      {
        role: 'windowMenu',
        submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }],
      },
    ]),
  );
}
