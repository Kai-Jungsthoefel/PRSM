import { useEffect, useState } from 'preact/hooks';
import type { LibrarySkill, Project, SkillAction, SkillInfo, SkillsOverview } from '../../../shared/types';
import { api } from '../api';
import { joinPath } from '../paths';
import { FILE_MANAGER } from '../platform';
import { copyPrompt, openDialog, openFile, showMenu, showToast, type MenuItem } from '../store';

/** What ipcRenderer.invoke puts in front of an error from the main process */
const cleanError = (e: unknown): string => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

const skillFile = (s: SkillInfo): string => joinPath(s.path, 'SKILL.md');

/**
 * The skill library (src/main/skills.ts): skills collected in one place, copied into the project
 * when it needs them. Shows for every skill of the library whether the project has it, and the
 * project's own skills that are not in the library yet.
 */
export function SkillsPanel({ project, visible }: { project: Project; visible: boolean }) {
  const [data, setData] = useState<SkillsOverview | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const reload = (): void => setTick((t) => t + 1);

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    api.skillsOverview(project.path).then(
      (d) => alive && (setData(d), setError('')),
      (e) => alive && setError(cleanError(e)),
    );
    return () => {
      alive = false;
    };
  }, [project.path, tick, visible]);

  // agents create and change skills too
  useEffect(() => {
    if (!visible) return;
    const timer = setInterval(reload, 5000);
    return () => clearInterval(timer);
  }, [visible]);

  const run = async (action: SkillAction, done?: string): Promise<string | null> => {
    try {
      const result = await api.skillsAction(action);
      if (done) showToast(done);
      reload();
      return result;
    } catch (e) {
      showToast('Failed: ' + cleanError(e));
      return null;
    }
  };

  const confirm = async (title: string, text: string, okLabel: string, danger = false): Promise<boolean> =>
    !!(await openDialog({ title, text, fields: [], okLabel, danger, cancel: true }));

  const targets = data?.targets.join(', ') ?? '';
  const where = (name: string): string => (data?.targets ?? []).map((t) => `${t}/${name}`).join(', ');

  const add = (s: LibrarySkill): void => void run({ kind: 'add', name: s.name, projectPath: project.path }, `Added ${s.name} to ${project.name} (${where(s.name)}).`);
  const update = async (s: LibrarySkill): Promise<void> => {
    if (await confirm(`Update “${s.name}” in this project?`, 'The project’s copy is replaced by the library’s version. Changes made in the project are lost.', 'Update'))
      void run({ kind: 'update', name: s.name, projectPath: project.path }, `Updated ${s.name} from the library.`);
  };
  const saveToLibrary = async (s: SkillInfo, replaces: boolean): Promise<void> => {
    if (
      !replaces ||
      (await confirm(
        `Save the project’s “${s.name}” to the library?`,
        'The library’s version is replaced. Other projects keep their copies until you update them.',
        'Save to library',
      ))
    )
      void run({ kind: 'save', name: s.name, projectPath: project.path }, `Saved ${s.name} to the library.`);
  };
  const remove = async (s: SkillInfo): Promise<void> => {
    if (await confirm(`Remove “${s.name}” from this project?`, `The project’s copy is deleted. ${data?.library.some((l) => l.name === s.name) ? 'The skill stays in the library.' : 'It is not in the library: save it there first if you want to keep it.'}`, 'Remove', true))
      void run({ kind: 'remove', name: s.name, projectPath: project.path }, `Removed ${s.name} from ${project.name}.`);
  };

  const libraryMenu = (s: LibrarySkill, x: number, y: number): void => {
    const items: MenuItem[] = [
      { label: 'Open SKILL.md', action: () => openFile(project.id, skillFile(s)) },
      { label: `Show in ${FILE_MANAGER}`, action: () => api.revealInExplorer(skillFile(s)) },
      { separator: true },
      s.project === 'missing'
        ? { label: 'Add to this project', hint: targets, action: () => add(s) }
        : { label: 'Remove from this project…', action: () => void remove(s) },
    ];
    if (s.project === 'differs') {
      items.push(
        { label: 'Update the project’s copy from the library…', action: () => void update(s) },
        { label: 'Save the project’s copy to the library…', action: () => void saveToLibrary(s, true) },
      );
    }
    items.push(
      { separator: true },
      {
        label: 'Copy prompt: “Improve this skill”',
        action: () =>
          copyPrompt(
            `Please improve the skill in ${s.path} (SKILL.md in the Agent Skills format). Keep the description precise about what it does and when to use it. Ask me what should change if I haven't said it.`,
          ),
      },
      {
        label: 'Delete from the library…',
        danger: true,
        action: async () => {
          if (await confirm(`Delete “${s.name}” from the library?`, 'It goes to the recycle bin. Copies in projects stay.', 'Delete', true))
            void run({ kind: 'delete', name: s.name }, `Deleted ${s.name} from the library.`);
        },
      },
    );
    showMenu(x, y, items);
  };

  const projectMenu = (s: SkillInfo & { target: string }, x: number, y: number): void =>
    showMenu(x, y, [
      { label: 'Open SKILL.md', action: () => openFile(project.id, skillFile(s)) },
      { label: `Show in ${FILE_MANAGER}`, action: () => api.revealInExplorer(skillFile(s)) },
      { separator: true },
      { label: 'Save to the library', action: () => void saveToLibrary(s, false) },
      { label: 'Remove from this project…', danger: true, action: () => void remove(s) },
    ]);

  const newSkill = async (): Promise<void> => {
    const values = await openDialog({
      title: 'New skill in the library',
      text: 'A skill is a folder with a SKILL.md: instructions an agent loads when the description fits the task.',
      fields: [
        { key: 'name', label: 'Name (lowercase letters, digits, hyphens)', value: '', placeholder: 'review-ui', mono: true },
        { key: 'description', label: 'What it does and when the agent should use it', value: '', multiline: true },
      ],
      okLabel: 'Create',
    });
    if (!values?.name?.trim()) return;
    const file = await run({ kind: 'create', name: values.name.trim(), description: values.description ?? '' });
    if (file) openFile(project.id, file);
  };

  const moreMenu = (x: number, y: number): void =>
    showMenu(x, y, [
      { label: 'New skill…', action: () => void newSkill() },
      {
        label: 'Import skills…',
        hint: 'a skill folder or a folder of skills',
        action: async () => {
          const folder = await api.skillsPickFolder();
          if (folder) void run({ kind: 'import', path: folder }, 'Imported into the library.');
        },
      },
      {
        label: 'Copy prompt: “Create a skill”',
        action: () =>
          data &&
          copyPrompt(
            `Please create a new skill for my skill library: a folder in ${data.libraryDir} named after the skill (lowercase letters, digits, hyphens) with a SKILL.md in the Agent Skills format – frontmatter with name and a description that says what it does and when to use it – plus any scripts or reference files it needs. Ask me what the skill should do if I haven't said it.`,
          ),
      },
      { separator: true },
      { label: 'Open the library folder', action: () => data && api.openWithDefaultApp(data.libraryDir) },
      {
        label: 'Folders in projects…',
        hint: targets,
        action: async () => {
          const values = await openDialog({
            title: 'Where skills go in a project',
            text: 'Agents look in different folders: .claude/skills (Claude Code; also Copilot and OpenCode), .agents/skills (Codex; also OpenCode), .github/skills (Copilot). Several folders, separated by commas: each gets a copy.',
            fields: [{ key: 'targets', label: 'Folders', value: targets, mono: true }],
            okLabel: 'Save',
          });
          if (values) void run({ kind: 'targets', targets: (values.targets ?? '').split(',') }, 'Saved.');
        },
      },
    ]);

  return (
    <div class="panel-inner">
      <div class="panel-head row">
        <span class="panel-title">Skills</span>
        <span class="spacer" />
        <button class="icon-btn" title="New skill in the library" onClick={() => void newSkill()}>
          ＋
        </button>
        <button
          class="icon-btn"
          title="More"
          onClick={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            moreMenu(r.left, r.bottom + 4);
          }}
        >
          ⋯
        </button>
      </div>
      <div class="panel-scroll">
        {error && <div class="hint">{error}</div>}
        <div class="section-head">
          <span>Library</span>
        </div>
        {data && data.library.length === 0 && (
          <div class="hint">No skills yet. ＋ creates one; ⋯ → “Import skills…” takes folders you already have, e.g. ~/.claude/skills.</div>
        )}
        {data?.library.map((s) => (
          <div
            key={s.name}
            class={'cmd skill ' + s.project}
            title={`${s.description}\n\n${s.path}`}
            onDblClick={() => openFile(project.id, skillFile(s))}
            onContextMenu={(e) => {
              e.preventDefault();
              libraryMenu(s, e.clientX, e.clientY);
            }}
          >
            <span class="cmd-text">
              <span class="cmd-name">{s.name}</span>
              <span class="skill-desc">{s.description || 'No description'}</span>
            </span>
            {s.project === 'missing' && (
              <button class="btn small skill-add" title={`Copy into this project (${where(s.name)})`} onClick={() => add(s)}>
                Add
              </button>
            )}
            {s.project === 'same' && (
              <span class="skill-state" title="In this project, the same as in the library">
                ✓
              </span>
            )}
            {s.project === 'differs' && (
              <button
                class="btn small skill-differs"
                title="The project’s copy differs from the library"
                onClick={(e) => {
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  showMenu(r.left, r.bottom + 4, [
                    { label: 'Update the project’s copy from the library…', action: () => void update(s) },
                    { label: 'Save the project’s copy to the library…', action: () => void saveToLibrary(s, true) },
                  ]);
                }}
              >
                Differs
              </button>
            )}
          </div>
        ))}
        {data && data.projectOnly.length > 0 && (
          <>
            <div class="section-head">
              <span>Only in this project</span>
            </div>
            {data.projectOnly.map((s) => (
              <div
                key={s.target + s.name}
                class="cmd skill project-only"
                title={`${s.description}\n\n${s.path}`}
                onDblClick={() => openFile(project.id, skillFile(s))}
                onContextMenu={(e) => {
                  e.preventDefault();
                  projectMenu(s, e.clientX, e.clientY);
                }}
              >
                <span class="cmd-text">
                  <span class="cmd-name">{s.name}</span>
                  <span class="skill-desc">
                    {s.target} · {s.description || 'No description'}
                  </span>
                </span>
                <button class="btn small" title="Copy into the library" onClick={() => void saveToLibrary(s, false)}>
                  To library
                </button>
              </div>
            ))}
          </>
        )}
        {data && (
          <div class="hint skills-foot">
            Added to {targets} in the project · double-click opens SKILL.md, right-click for more
          </div>
        )}
      </div>
    </div>
  );
}
