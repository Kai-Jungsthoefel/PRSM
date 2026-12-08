import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, normalize, relative, sep } from 'node:path';
import { shell } from 'electron';
import type { LibrarySkill, SkillAction, SkillInfo, SkillsOverview } from '../shared/types';

/**
 * The skill library: skills (folders with SKILL.md, Agent Skills format) the user collects in one
 * place and copies into a project when it needs them. Copies, not links: they can be committed and
 * work for everyone who clones the project. Whether a project's copy still matches the library is
 * decided by the content of all files.
 *
 * Agents look for project skills in different folders: Claude Code in .claude/skills (also read by
 * Copilot and OpenCode), Codex in .agents/skills (also OpenCode), Copilot in .github/skills. The user
 * picks the folders skills are copied to (`targets`); PRSM finds them in all of these.
 */

const DEFAULT_TARGETS = ['.claude/skills'];
const KNOWN_TARGETS = ['.claude/skills', '.agents/skills', '.github/skills', '.opencode/skills'];
/** Names of new skills, as the Agent Skills format wants them */
const NEW_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SKIP = new Set(['.git', 'node_modules', '.DS_Store', 'Thumbs.db']);

function safeName(name: string): string {
  if (!name || name === '.' || name === '..' || /[\\/:*?"<>|\x00-\x1f]/.test(name)) throw new Error(`Invalid skill name: ${name}`);
  return name;
}

/** "description" from the frontmatter of SKILL.md, also as a folded block (description: >) */
export function skillDescription(markdown: string): string {
  const front = /^﻿?---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)?.[1];
  if (!front) return '';
  const lines = front.split(/\r?\n/);
  const i = lines.findIndex((l) => /^description:/.test(l));
  if (i < 0) return '';
  let value = lines[i]!.replace(/^description:\s*/, '');
  if (/^[>|][+-]?$/.test(value)) {
    const block: string[] = [];
    for (const l of lines.slice(i + 1)) {
      if (!/^\s+\S/.test(l) && l.trim()) break;
      block.push(l.trim());
    }
    value = block.join(' ').trim();
  }
  return value.replace(/^(["'])(.*)\1$/, '$2').trim();
}

/** Content of all files of a skill; line endings don't count (Git may change them on checkout). */
async function hashDir(dir: string): Promise<string> {
  const hash = createHash('sha256');
  const walk = async (d: string): Promise<void> => {
    const entries = (await readdir(d, { withFileTypes: true })).filter((e) => !SKIP.has(e.name)).sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const e of entries) {
      const full = join(d, e.name);
      if (e.isDirectory()) await walk(full);
      else if (e.isFile()) {
        hash.update(relative(dir, full).split(sep).join('/') + '\0');
        hash.update((await readFile(full)).toString('latin1').replace(/\r\n/g, '\n'));
        hash.update('\0');
      }
    }
  };
  await walk(dir);
  return hash.digest('hex');
}

/** Skill folders (with SKILL.md) directly in `dir` */
async function skillsIn(dir: string): Promise<SkillInfo[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: SkillInfo[] = [];
  for (const e of entries) {
    if (!e.isDirectory() || SKIP.has(e.name)) continue;
    const path = join(dir, e.name);
    try {
      out.push({ name: e.name, path, description: skillDescription(await readFile(join(path, 'SKILL.md'), 'utf8')) });
    } catch {
      // no SKILL.md: not a skill
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Makes `dest` an exact copy of `src` */
async function mirror(src: string, dest: string): Promise<void> {
  await rm(dest, { recursive: true, force: true });
  await cp(src, dest, { recursive: true, filter: (s) => !SKIP.has(basename(s)) });
}

export class SkillLibrary {
  /** dir: the library; settingsFile: which folders of a project skills are copied to */
  constructor(
    readonly dir: string,
    private readonly settingsFile: string,
  ) {}

  async targets(): Promise<string[]> {
    try {
      const t = (JSON.parse(await readFile(this.settingsFile, 'utf8')) as { targets?: unknown }).targets;
      if (Array.isArray(t) && t.length && t.every((x) => typeof x === 'string')) return t as string[];
    } catch {
      // not set yet
    }
    return DEFAULT_TARGETS;
  }

  async overview(projectPath: string): Promise<SkillsOverview> {
    await mkdir(this.dir, { recursive: true });
    const targets = await this.targets();
    const library = await skillsIn(this.dir);
    const inProject = new Map<string, (SkillInfo & { target: string })[]>();
    for (const target of [...new Set([...targets, ...KNOWN_TARGETS])]) {
      for (const s of await skillsIn(join(projectPath, target))) {
        const list = inProject.get(s.name) ?? [];
        list.push({ ...s, target });
        inProject.set(s.name, list);
      }
    }
    const result: LibrarySkill[] = [];
    for (const s of library) {
      const copies = inProject.get(s.name);
      let state: LibrarySkill['project'] = 'missing';
      if (copies) {
        const own = await hashDir(s.path);
        state = (await Promise.all(copies.map((c) => hashDir(c.path)))).every((h) => h === own) ? 'same' : 'differs';
      }
      result.push({ ...s, project: state });
    }
    const known = new Set(library.map((s) => s.name));
    const projectOnly = [...inProject.entries()].filter(([name]) => !known.has(name)).map(([, copies]) => copies[0]!);
    return { libraryDir: this.dir, targets, library: result, projectOnly };
  }

  /** Copies of a skill in a project, in all folders where agents look */
  private async projectCopies(name: string, projectPath: string): Promise<string[]> {
    const targets = [...new Set([...(await this.targets()), ...KNOWN_TARGETS])];
    return targets.map((t) => join(projectPath, t, name)).filter((p) => existsSync(join(p, 'SKILL.md')));
  }

  /** Runs an action; returns the SKILL.md of a new skill (create), otherwise null. */
  async action(a: SkillAction): Promise<string | null> {
    switch (a.kind) {
      case 'add':
      case 'update': {
        const src = join(this.dir, safeName(a.name));
        if (!existsSync(join(src, 'SKILL.md'))) throw new Error(`“${a.name}” is not in the library.`);
        const existing = await this.projectCopies(a.name, a.projectPath);
        // update the copies where they are; a new skill goes into the chosen folders
        const dests = a.kind === 'update' && existing.length ? existing : (await this.targets()).map((t) => join(a.projectPath, t, a.name));
        for (const dest of dests) await mirror(src, dest);
        return null;
      }
      case 'remove':
        for (const copy of await this.projectCopies(safeName(a.name), a.projectPath)) await rm(copy, { recursive: true, force: true });
        return null;
      case 'save': {
        const [copy] = await this.projectCopies(safeName(a.name), a.projectPath);
        if (!copy) throw new Error(`“${a.name}” is not in this project.`);
        await mirror(copy, join(this.dir, a.name));
        return null;
      }
      case 'import': {
        const skills = existsSync(join(a.path, 'SKILL.md')) ? [{ name: basename(a.path), path: a.path }] : await skillsIn(a.path);
        if (!skills.length) throw new Error('No SKILL.md in this folder or the folders in it.');
        for (const s of skills) await mirror(s.path, join(this.dir, safeName(s.name)));
        return null;
      }
      case 'create': {
        if (!NEW_NAME.test(a.name) || a.name.length > 64) throw new Error('Name: lowercase letters, digits and hyphens, e.g. “review-ui”.');
        const dir = join(this.dir, a.name);
        if (existsSync(dir)) throw new Error(`“${a.name}” is already in the library.`);
        await mkdir(dir, { recursive: true });
        const file = join(dir, 'SKILL.md');
        const description = a.description.replace(/\s+/g, ' ').trim() || 'TODO: what this skill does and when the agent should use it.';
        const title = a.name.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
        await writeFile(
          file,
          `---\nname: ${a.name}\ndescription: ${description}\n---\n\n# ${title}\n\nInstructions for the agent: when to use this skill and what to do, step by step.\n`,
          'utf8',
        );
        return file;
      }
      case 'delete': {
        const dir = join(this.dir, safeName(a.name));
        if (existsSync(dir)) await shell.trashItem(dir);
        return null;
      }
      case 'targets': {
        const targets = [...new Set(a.targets.map((t) => normalize(t.trim()).split(sep).join('/').replace(/\/+$/, '')).filter(Boolean))];
        if (!targets.length) throw new Error('At least one folder is needed.');
        for (const t of targets) if (isAbsolute(t) || t.split('/').includes('..')) throw new Error(`Not a folder inside the project: ${t}`);
        await writeFile(this.settingsFile, JSON.stringify({ targets }, null, 2) + '\n', 'utf8');
        return null;
      }
    }
  }
}
