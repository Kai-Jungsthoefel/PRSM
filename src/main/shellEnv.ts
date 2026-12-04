import { execFileSync } from 'node:child_process';
import { delimiter, dirname, join, resolve } from 'node:path';

/**
 * Die Umgebung für neue Terminals soll der eines frisch geöffneten Terminals entsprechen, nicht der
 * des Prozesses, der PRSM gestartet hat. Startet man PRSM mit `npm start` oder `npm run dev`,
 * hinterlassen npm und electron-vite Spuren, die in jedem Terminal stören würden:
 *   - NODE_ENV=production: `npm install` lässt dann alle devDependencies weg
 *   - npm_*-Variablen, INIT_CWD, NODE: npm und andere Werkzeuge halten das Terminal für ein laufendes npm-Skript
 *   - PATH-Einträge …\node_modules\.bin und node-gyp-bin: `tsc`, `vite` usw. kämen aus PRSMs eigenem node_modules
 * Was der Nutzer selbst dauerhaft gesetzt hat (unter Windows Benutzer- und Systemvariablen), bleibt.
 *
 * On macOS and Linux, add what an ordinary terminal brings along: LANG (a Mac app started from the
 * Dock has none, and umlauts in the shell would break) and COLORTERM for true color. On Linux, Electron
 * changes XDG_CURRENT_DESKTOP and keeps the real value; that one comes back.
 * systemLocale: e.g. "de-DE" (app.getSystemLocale()).
 */
export function terminalEnv(base: NodeJS.ProcessEnv, systemLocale = '', platform: NodeJS.Platform = process.platform): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) if (value !== undefined) env[key] = value;
  if (platform !== 'win32') {
    if (!env.LANG && !env.LC_ALL && !env.LC_CTYPE) {
      const m = /^([a-z]{2,3})[-_]([A-Z]{2})\b/.exec(systemLocale);
      env.LANG = m ? `${m[1]}_${m[2]}.UTF-8` : 'en_US.UTF-8';
    }
    env.COLORTERM ??= 'truecolor';
    if (env.ORIGINAL_XDG_CURRENT_DESKTOP !== undefined) {
      env.XDG_CURRENT_DESKTOP = env.ORIGINAL_XDG_CURRENT_DESKTOP;
      delete env.ORIGINAL_XDG_CURRENT_DESKTOP;
    }
  }
  const launchedByNpm = !!base.npm_lifecycle_event;
  const userSet = userSetVariables();
  for (const key of Object.keys(env)) {
    const name = key.toLowerCase();
    if (name === 'electron_run_as_node' || name === 'electron_renderer_url') delete env[key];
    else if (userSet.has(name)) continue;
    else if (name === 'node_env') delete env[key];
    else if (launchedByNpm && (name.startsWith('npm_') || name === 'init_cwd' || name === 'node')) delete env[key];
  }
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path');
  if (launchedByNpm && pathKey) {
    const added = npmPathEntries(base.INIT_CWD);
    env[pathKey] = env[pathKey]!
      .split(delimiter)
      .filter((entry) => entry && !added(entry))
      .join(delimiter);
  }
  return env;
}

/** Erkennt die PATH-Einträge, die `npm run` voranstellt: node_modules\.bin aller Ordner über dem Startordner und node-gyp-bin. */
function npmPathEntries(initCwd: string | undefined): (entry: string) => boolean {
  const bins = new Set<string>();
  if (initCwd) {
    for (let dir = resolve(initCwd); ; dir = dirname(dir)) {
      bins.add(normalize(join(dir, 'node_modules', '.bin')));
      if (dirname(dir) === dir) break;
    }
  }
  return (entry) => {
    const n = normalize(entry);
    return bins.has(n) || /[\\/]@npmcli[\\/]run-script[\\/]lib[\\/]node-gyp-bin$/i.test(n);
  };
}

function normalize(path: string): string {
  const p = resolve(path).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? p.toLowerCase() : p;
}

let userSetCache: Set<string> | null = null;

/** Namen der dauerhaft gesetzten Umgebungsvariablen (klein geschrieben). Nur unter Windows bekannt, sonst leer. */
function userSetVariables(): Set<string> {
  if (userSetCache) return userSetCache;
  const names = new Set<string>();
  if (process.platform === 'win32') {
    for (const key of ['HKCU\\Environment', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment']) {
      try {
        const out = execFileSync('reg.exe', ['query', key], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
        for (const line of out.split(/\r?\n/)) {
          const m = /^ {4}(.+?) {4}REG_\w+/.exec(line);
          if (m) names.add(m[1]!.toLowerCase());
        }
      } catch {
        // nicht lesbar: dann gilt nichts als dauerhaft gesetzt
      }
    }
  }
  userSetCache = names;
  return names;
}
