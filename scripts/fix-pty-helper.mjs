// node-pty starts shells on macOS and Linux through a small program, spawn-helper. The npm package of
// node-pty 1.1.0 ships the macOS prebuilds without the executable bit, so every terminal fails with
// "posix_spawnp failed". This sets the bit again after npm install. Nothing to do on Windows.
import { chmodSync, existsSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

if (process.platform === 'win32') process.exit(0);

const require = createRequire(import.meta.url);
let ptyDir;
try {
  ptyDir = dirname(require.resolve('node-pty/package.json'));
} catch {
  process.exit(0); // node-pty not installed (yet)
}

const helpers = [join(ptyDir, 'build', 'Release', 'spawn-helper')];
const prebuilds = join(ptyDir, 'prebuilds');
if (existsSync(prebuilds)) for (const dir of readdirSync(prebuilds)) helpers.push(join(prebuilds, dir, 'spawn-helper'));

for (const file of helpers) {
  if (!existsSync(file)) continue;
  const mode = statSync(file).mode;
  if ((mode & 0o111) === 0o111) continue;
  chmodSync(file, mode | 0o755);
  console.log(`Made executable: ${file}`);
}
