import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { GitChangedFile, GitCommit, GitCommitDetails, GitFile, GitRef, GitStatus } from '../shared/types';

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      ['-c', 'core.quotepath=off', '-c', 'color.ui=never', ...args],
      { cwd, windowsHide: true, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' } },
      (err, stdout, stderr) => {
        if (err) reject(new Error(stderr || err.message));
        else resolve(stdout);
      },
    );
  });
}

export async function gitStatus(cwd: string): Promise<GitStatus> {
  const empty: GitStatus = { isRepo: false, branch: '', upstream: '', ahead: 0, behind: 0, files: [], prefix: '' };
  let out: string;
  let prefix: string;
  try {
    [out, prefix] = await Promise.all([
      git(cwd, ['status', '--porcelain=v1', '-b', '-z', '--untracked-files=all']),
      git(cwd, ['rev-parse', '--show-prefix']),
    ]);
  } catch {
    return empty;
  }
  const parts = out.split('\0');
  const status: GitStatus = { ...empty, isRepo: true, prefix: prefix.trim() };
  const files: GitFile[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (!part) continue;
    if (part.startsWith('## ')) {
      // "## main...origin/main [ahead 1, behind 2]" oder "## No commits yet on main"
      const head = part.slice(3).replace(/^(No commits yet on |Initial commit on )/, '');
      const info = /\[(.*)\]$/.exec(head)?.[1] ?? '';
      const refs = head.replace(/\s*\[.*\]$/, '');
      const [branch = '', upstream = ''] = refs.split('...');
      status.branch = branch === 'HEAD (no branch)' ? 'losgelöster HEAD' : branch;
      status.upstream = upstream;
      status.ahead = Number(/ahead (\d+)/.exec(info)?.[1] ?? 0);
      status.behind = Number(/behind (\d+)/.exec(info)?.[1] ?? 0);
      continue;
    }
    const index = part[0] ?? ' ';
    const work = part[1] ?? ' ';
    const path = part.slice(3);
    files.push({ path, index, work });
    // Bei Umbenennungen folgt der alte Pfad als eigenes Feld
    if (index === 'R' || index === 'C') i++;
  }
  status.files = files;
  return status;
}

function parseRefs(decoration: string): GitRef[] {
  const refs: GitRef[] = [];
  for (const part of decoration.split(', ')) {
    if (!part) continue;
    if (part.startsWith('HEAD -> ')) refs.push({ kind: 'head', name: part.slice(8).replace(/^refs\/heads\//, '') });
    else if (part === 'HEAD') refs.push({ kind: 'head', name: 'HEAD' });
    else if (part.startsWith('tag: ')) refs.push({ kind: 'tag', name: part.slice(5).replace(/^refs\/tags\//, '') });
    else if (part.startsWith('refs/heads/')) refs.push({ kind: 'branch', name: part.slice(11) });
    else if (part.startsWith('refs/remotes/') && !part.endsWith('/HEAD')) refs.push({ kind: 'remote', name: part.slice(13) });
  }
  return refs;
}

export async function gitLog(cwd: string, limit = 300): Promise<GitCommit[]> {
  let out: string;
  try {
    out = await git(cwd, [
      'log',
      '--exclude=refs/stash',
      '--all',
      '--date-order',
      '-n',
      String(Math.max(1, Math.min(limit, 5000))),
      '--decorate=full',
      '--format=%H%x01%h%x01%P%x01%D%x01%s%x01%an%x01%ae%x01%ct',
    ]);
  } catch {
    return [];
  }
  return out
    .split('\n')
    .filter((l) => l.includes('\x01'))
    .map((line) => {
      const [hash = '', short = '', parents = '', refs = '', subject = '', author = '', email = '', time = '0'] = line.split('\x01');
      return { hash, short, parents: parents ? parents.split(' ') : [], refs: parseRefs(refs), subject, author, email, time: Number(time) };
    });
}

const HASH_RE = /^[0-9a-f]{4,64}$/i;

export async function gitCommitDetails(cwd: string, hash: string): Promise<GitCommitDetails | null> {
  if (!HASH_RE.test(hash)) return null;
  try {
    const meta = await git(cwd, ['show', '-s', '--format=%H%x00%P%x00%an%x00%ae%x00%aI%x00%B', hash]);
    const [full = hash, parents = '', author = '', email = '', date = '', ...message] = meta.split('\0');
    const lines = message.join('\0').replace(/\s+$/, '').split('\n');
    const parentList = parents.trim() ? parents.trim().split(' ') : [];
    const args = parentList.length
      ? ['diff-tree', '--no-commit-id', '-r', '-M', '--name-status', '-z', parentList[0]!, full]
      : ['diff-tree', '--no-commit-id', '--root', '-r', '-M', '--name-status', '-z', full];
    const tokens = (await git(cwd, args)).split('\0');
    const files: GitChangedFile[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const status = tokens[i];
      if (!status) continue;
      if (status.startsWith('R') || status.startsWith('C')) {
        files.push({ status: status[0]!, oldPath: tokens[i + 1] ?? '', path: tokens[i + 2] ?? '' });
        i += 2;
      } else {
        files.push({ status: status[0]!, path: tokens[i + 1] ?? '' });
        i += 1;
      }
    }
    return {
      hash: full,
      parents: parentList,
      author,
      email,
      date,
      subject: lines[0] ?? '',
      body: lines.slice(1).join('\n').trim(),
      files,
    };
  } catch {
    return null;
  }
}

export async function gitCommitFileDiff(cwd: string, hash: string, parent: string, file: GitChangedFile): Promise<string> {
  if (!HASH_RE.test(hash) || (parent && !HASH_RE.test(parent))) return 'Ungültiger Commit';
  const paths = file.oldPath ? [file.oldPath, file.path] : [file.path];
  const args = parent ? ['diff', '-M', parent, hash, '--', ...paths] : ['show', '--format=', hash, '--', ...paths];
  return git(cwd, args).catch((e: Error) => e.message);
}

export async function gitDiff(cwd: string, file: string, untracked: boolean): Promise<string> {
  if (untracked) {
    try {
      const text = await readFile(join(cwd, file), 'utf8');
      const lines = text.replace(/\r\n/g, '\n').split('\n');
      if (lines[lines.length - 1] === '') lines.pop();
      return [`Neue Datei: ${file}`, `@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => '+' + l)].join('\n');
    } catch (e) {
      return `Datei kann nicht gelesen werden: ${(e as Error).message}`;
    }
  }
  try {
    return await git(cwd, ['diff', 'HEAD', '--', file]);
  } catch {
    // noch kein Commit vorhanden
    return git(cwd, ['diff', '--cached', '--', file]).catch((e: Error) => e.message);
  }
}

export async function gitShow(cwd: string, hash: string): Promise<string> {
  if (!/^[0-9a-f]{4,40}$/i.test(hash)) return 'Ungültiger Commit';
  return git(cwd, ['show', '--stat', '--patch', '--format=commit %H%nAutor:  %an <%ae>%nDatum:  %ad%n%n%w(0,4,4)%B', hash]).catch(
    (e: Error) => e.message,
  );
}
