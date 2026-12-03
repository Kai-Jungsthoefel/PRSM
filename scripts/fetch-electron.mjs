// npm führt die Install-Skripte von Abhängigkeiten hier nicht aus, deshalb laden
// wir das Electron-Binary selbst nach. Der Firmen-Proxy aus der npm-Konfiguration
// wird an den Electron-Downloader durchgereicht.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);

let electronDir;
try {
  electronDir = dirname(require.resolve('electron/package.json'));
} catch {
  process.exit(0); // electron (noch) nicht installiert
}

if (existsSync(join(electronDir, 'dist', 'electron.exe')) || existsSync(join(electronDir, 'dist', 'electron'))) {
  process.exit(0);
}

const proxy = process.env.npm_config_https_proxy || process.env.npm_config_proxy || process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
if (proxy) {
  process.env.ELECTRON_GET_USE_PROXY = '1';
  process.env.GLOBAL_AGENT_HTTPS_PROXY = proxy;
  process.env.GLOBAL_AGENT_HTTP_PROXY = proxy;
}

console.log('Lade Electron herunter' + (proxy ? ` (über Proxy ${proxy})` : '') + ' …');
require(join(electronDir, 'install.js'));
