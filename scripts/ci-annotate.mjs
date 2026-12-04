// Turns the failed checks of a test log into one GitHub Actions annotation. Unlike the log itself,
// annotations of a public repository can be read without signing in (check-runs API).
// Usage: node scripts/ci-annotate.mjs <log file>
import { readFileSync } from 'node:fs';

const MAX = 4000;
const lines = readFileSync(process.argv[2] ?? 'test-output.log', 'utf8')
  .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
  .split(/\r?\n/);

// a failed check and the indented detail lines right below it
const failures = [];
for (let i = 0; i < lines.length; i++) {
  if (!/^(FEHLER|FAIL)\b/.test(lines[i])) continue;
  failures.push(lines[i]);
  while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) failures.push(lines[++i]);
}

const title = failures.length ? 'Failed checks' : 'Tests failed (last lines of the output)';
let text = (failures.length ? failures : lines.filter((l) => l.trim()).slice(-25)).join('\n');
if (text.length > MAX) text = text.slice(0, MAX) + '\n…';

const escape = (s) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
console.log(`::error title=${escape(title).replace(/[:,]/g, ' ')}::${escape(text)}`);
