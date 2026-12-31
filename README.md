# PRSM

**P**rojects · **R**epos · **S**hells · **M**arkdown, pronounced like “prism”: a prism fans a beam of light out into colors, PRSM fans one window out into your projects.

One window for all your projects: terminals, saved commands, files and Git. Every project has its own color.

PRSM is an Electron app for Windows, macOS and Linux. On the Mac, all shortcuts use ⌘ instead of Ctrl; Ctrl+C interrupts in the terminal as usual.

## Features

- **Projects**: The list on the left shows the projects of this session under “Open” (Ctrl+1 … 9 switches) and all others under “Recent”. The title bar and accents take on the color of the active project. Right-click a project to rename it, change its color, pin it or close it.
- **Pick up where you left off**: Just close PRSM in the evening. Next time everything is back: open projects, tabs with their names, panes, files and the side panel.
  - Every terminal starts in the folder it was last in. Its previous content (up to 2000 lines) is shown dimmed above the new prompt, under a “Saved …” separator.
  - A command that was still running when you closed PRSM (e.g. `claude` or `npm run dev`) is back on the command line, but only runs when you press Enter.
  - If something is still running, PRSM asks before closing.
  - The session is stored in `prsm-session.json` in PRSM's data folder: `%APPDATA%\prsm`, on the Mac `~/Library/Application Support/prsm`, on Linux `~/.config/prsm`. PRSM saves the layout continuously, so a crash costs nothing. Terminal content is only saved on close; the file keeps it until the next start and then only the layout.
- **Terminals**: Terminal tabs per project. On Windows they run PowerShell (version 7 if installed), on the Mac and on Linux your own shell if it is zsh, bash or pwsh (otherwise zsh or bash). Your startup files (`$PROFILE`, `~/.zshrc`, `~/.bashrc` …) and your prompt stay as they are. On the Mac the shells start as login shells, like in the macOS Terminal, so that e.g. Homebrew is on the PATH. The environment variable `PRSM_SHELL` picks another shell, e.g. `PRSM_SHELL=pwsh`, or `PRSM_SHELL=bash` for Git Bash on Windows.
  - A tab shows whether something is running (green pulse) and whether an AI agent is running (✳: Claude Code, Codex, OpenCode, Copilot, Gemini or Aider).
  - Terminals get your normal environment, even when PRSM was started with `npm start`: they don't inherit `NODE_ENV`, the `npm_*` variables or PRSM's own `node_modules/.bin` on the PATH (otherwise `npm install` would skip devDependencies there). Variables you set permanently yourself are kept.
- **Paste images**: If the clipboard holds a screenshot (e.g. from the Snipping Tool), Ctrl+V saves it as a PNG in the temp folder under `prsm-images` (on Linux in a folder that only you own) and pastes its path. AI agents such as Claude Code then attach the image. Pasted images are cleaned up after a week.
- **Voice input**: Hold the right Ctrl key (Mac: right ⌥), speak, release. The recognized text goes into the active terminal (whatever runs there: Claude, Codex, a shell …) or the focused text field. It is inserted but never submitted: you press Enter yourself. Alternatively click 🎤 on the right of the tab bar, speak, and click again (Esc cancels).
  - Recognition runs locally with NVIDIA [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) via [whisper.node](https://github.com/mybigday/whisper.node). It understands 25 European languages, including English and German, detects the language by itself and adds punctuation. No recording leaves your computer.
  - It runs on the graphics card if there is one: on Windows and Linux via Vulkan (NVIDIA, AMD, Intel), on the Mac via Metal. Otherwise it runs on the CPU; a sentence then takes about a second instead of a tenth of a second. If it crashes with Vulkan, PRSM switches to the CPU for good. ⚙ shows what it runs on.
  - The first time, PRSM offers to download the model (about 670 MB, verified against a fixed checksum) to `%LOCALAPPDATA%\prsm\stt`, on the Mac `~/Library/Application Support/prsm/stt`, on Linux `~/.local/share/prsm/stt`. You can also start the setup via ⚙ → “Set up voice input…”.
  - Ctrl+C and other shortcuts with the right Ctrl key keep working: recording only starts once the key has been held alone for a moment.
  - The microphone is only open while recording and for 15 seconds afterwards, so a second dictation starts instantly. If it takes a moment to open, PRSM shows “Starting the microphone …”: speak once “Recording” appears. PRSM preloads the model shortly after start and releases it after 30 minutes without dictation.
- **Panes**: A tab can show several terminals, files or the Git history side by side or stacked.
  - Ctrl+Shift+D splits to the right, Ctrl+Shift+U splits down. The buttons on the right of the tab bar do the same.
  - Drag a tab onto a pane to dock it left, right, top or bottom. Hovering over another tab while dragging opens it.
  - Move panes by their header. Dropped on the tab bar, a pane becomes its own tab again.
  - Drag a divider to resize; Alt+arrow keys (Mac: ⌥⌘+arrow keys) move between panes.
- **Rename**: Double-click a tab or press F2. Rename panes by double-clicking their header.
- **Commands**: Everything you type in a terminal lands in the project's history automatically as soon as it starts, with folder and success or failure. A server that runs until you close PRSM is there too, and a command you stop with Ctrl+C doesn't count as failed. ☆ saves a command under a name. ▶ runs it in a new tab, ↵ in the active terminal. Scripts from `package.json` are offered automatically.
- **Search** (Ctrl+Shift+P): projects and saved commands of all projects, e.g. type “myapp dev” and press Enter.
- **Files**: A file tree with colored icons per file type (TS, JS, React, Markdown, JSON, CSS, HTML, images, PowerShell, Office, config …) and colored folders for common names like `src`, `docs` or `scripts`. ❯_ opens a terminal in that folder. Markdown is rendered nicely and updates when an agent changes the file.
  - Uncommitted changes are visible at a glance, like in VS Code: files get their Git letter (N new, M modified, A added, R renamed, ! conflict) and color, folders with changes inside get a colored dot. Deleted files stay in place struck through with a D; a click shows the change.
  - The tree polls the Git status every 3 seconds. Files that an agent creates or deletes show up without reloading.
- **Comments for the AI**: Select text in a Markdown file and click “✳ Comment for the AI”. The comment is written into the file as `<!-- @ai on "…": … -->`. “⧉ Copy prompt for n comments” puts a prompt on the clipboard that has an agent work through the comments. Paste it into your running session, whether that is Claude Code, Codex, OpenCode or another tool.
- **Agents can open terminals and show pages**: An AI agent running in a PRSM terminal (Claude Code, Codex, OpenCode, …) can open terminals itself, e.g. for a dev server, read their output, wait for a line like “ready”, and show you HTML pages in a PRSM tab. In PRSM's terminals it uses the command `prsm` (`prsm help`), or the same functions as MCP tools (`prsm mcp`).
  - ⚙ → “Connect AI agents…” copies a prompt: paste it into your agent and it registers the MCP server and the skill in `resources/agent/skills/prsm` for itself, whichever tool it is.
  - New tabs open in the background with a dot on the tab, so you can keep typing; they only take the keyboard focus when the agent asks for it.
  - Agents may read every terminal of their project, but only type into, stop or close terminals an agent opened, never your own.
  - Agents can check what they built: `prsm screenshot page.html` renders a page or dev server in a window you never see and returns the PNG (as an image over MCP) with the console errors and missing files while loading. `prsm view errors` lists the errors of a page open in a view since it last loaded.
  - The connection runs over a named pipe (on macOS and Linux a Unix socket in a folder only you can open) with a token that only PRSM's terminals know. There is no network port.
- **Agent waits for you**: When an agent in a terminal needs you, PRSM marks it: ✳ on the terminal, a dot on its tab, a pulsing ✳ on the project in the sidebar, a toast, and a desktop notification while PRSM is in the background (a click on it leads to the terminal). Looking at the terminal or typing in it clears it.
  - PRSM notices it without any setup: an agent that worked (animated its status line) for a while after your last key and then falls quiet is waiting for you, whether it's done, asks a question or wants a permission. The ✳ in the tab tells which terminals run an agent.
  - Also a bell in any terminal (e.g. `make; printf '\a'`), terminal notifications (OSC 9 like iTerm2, OSC 777 like Ghostty and WezTerm) and `prsm notify "message"` from an agent.
  - On Windows, desktop notifications may need the Start menu shortcut (⚙ → “Create shortcuts”).
- **Skill library**: The Skills panel collects your skills (folders with a `SKILL.md` in the Agent Skills format) in one place, in PRSM's data folder under `skills`, and copies them into a project when it needs them.
  - Every skill shows whether the project has it (✓), lacks it (“Add”) or has a different copy (“Differs”: update it from the library or save it to the library). Skills that only the project has can go into the library.
  - Skills go into `.claude/skills` (read by Claude Code, Copilot and OpenCode). ⋯ → “Folders in projects…” adds e.g. `.agents/skills` for Codex or `.github/skills` for Copilot; each gets a copy. Copies, not links: they can be committed and work for everyone who clones the project.
  - ＋ creates a skill and opens its SKILL.md; ⋯ → “Import skills…” takes a skill folder or a folder full of them (e.g. `~/.claude/skills`); “Copy prompt: Create a skill” has your agent write a new one into the library.
- **HTML preview**: “Preview” in the file view or “Open preview” in the file tree shows an HTML file as a page; from a terminal `prsm open page.html` or `prsm open http://localhost:5173` does the same.
  - The page reloads by itself when the HTML or anything it loaded changes (CSS, JS, images, data) and keeps its scroll position. Files are read fresh for every request and never kept open, so an agent can rewrite them at any time.
  - Made for pages an agent builds for you, e.g. to rate design variants at your own pace while it keeps working. In the page, `prsm.save(name, data)` writes `name.json` next to it and `prsm.load(name)` reads it back after a reload; saving doesn't reload the page. Downloads land next to the page without a dialog, and `localStorage` works. The agent reads the file when it needs it; nothing waits for you.
  - Pages run sandboxed with their own origin and can't reach PRSM itself. Only files and local dev servers (`localhost`, `127.0.0.1`) are shown; links elsewhere open in the browser.
- **Copy prompts**: In other places, too, PRSM copies ready-made prompts instead of starting a session itself: right-click a file → “Copy prompt: “Take a look at this””, the copy icon next to “Changes” in the Git panel (commit the changes), and “⧉ Copy prompt: explain commit” in the commit details. Prompts contain full paths so they work in any session.
- **Git**: branch, ↑/↓ compared to the remote, changed files with diff.
  - The history is a real graph: lines per branch, merge points, labels for branches, remote branches (☁) and tags.
  - The current branch is highlighted in the project color.
  - The full history (clock icon) opens as a tab, with a filter, avatars and commit details showing the changed files and their diff. Uncommitted changes are listed at the top.

## Requirements

- Windows 10 or 11, macOS or Linux
- [Node.js](https://nodejs.org/) 22.12 or newer (the CI uses Node.js 24)
- [Git](https://git-scm.com/)
- On Linux, `npm install` also needs a C++ compiler and Python 3, because it builds the terminal library node-pty itself (Debian/Ubuntu: `sudo apt install build-essential python3`).

## Getting started

```sh
git clone https://github.com/Kai-Jungsthoefel/PRSM.git
cd PRSM
npm install
npm run build
npm start
```

`npm install` also downloads Electron. It does this in its own `postinstall` step (`scripts/fetch-electron.mjs`), so it works even where npm doesn't run the install scripts of dependencies. A proxy from your npm configuration is passed on.

Then, in PRSM, via ⚙ (bottom left):

- Windows:
  - **Create shortcuts**: Start menu and desktop. To pin PRSM to the taskbar: Start menu → PRSM → Pin to taskbar.
  - **Set up Explorer right-click**: “Open in PRSM” on every folder. On Windows 11 it is under “Show more options”. If PRSM is already open, the folder opens there as a project.
- Linux: **Add to application menu** creates `~/.local/share/applications/prsm.desktop`. PRSM then appears in the application menu, and “Open with …” → PRSM in the file manager opens a folder as a project.
- Mac: nothing of this yet. It needs an app bundle; until then PRSM starts with `npm start`.
- **Set up voice input**: downloads the speech model (see above).

You can also simply drag folders from Explorer, Finder or your file manager onto the window.

Shortcuts and the menu entry start the built version, so run `npm run build` after changing the code.

## Development

```sh
npm run dev        # with hot reload (Ctrl+R reloads, F12 opens DevTools)
npm test           # type check, Markdown and shell tests, build and smoke tests with screenshots (out/smoke)
```

On GitHub, `npm test` runs on every push on Windows, macOS and Linux (`.github/workflows/test.yml`); the screenshots are attached to the run as an artifact.

`scripts/check-shells.mjs` starts every installed shell without Electron and checks that it reports to PRSM what happens in it and that it loads the user's startup files: PowerShell and Git Bash on Windows, otherwise bash, zsh and pwsh. The smoke tests run with the shell PRSM starts anyway. With `PRSM_SHELL=bash` you test the app with bash on Windows, i.e. the path macOS and Linux take.

The test windows open in the background, off-screen and without focus, so they don't pop up over your work. Set `PRSM_TEST_SHOW=1` to watch them.

`npm test` also checks voice input (`scripts/smoke-stt.mjs`). If it is set up, Windows text-to-speech speaks a German sentence, PRSM gets it as its microphone, and the test measures how fast the text appears in the terminal: once with automatic selection (GPU if available) and once forced onto the CPU. Otherwise it only checks the key handling. `PRSM_STT_VARIANT=default` forces the CPU, `PRSM_STT_DIR` points to a different model folder.

`scripts/smoke-session.mjs` closes PRSM like at the end of a workday while a command is still running, then opens it again. Tabs, panes, folders, terminal content and the pre-typed command have to come back.

Structure:

- `src/main`: the Electron main process: window, project list (`prsm-state.json` in the data folder; a list from the time PRSM was called “Cockpit” is picked up on first start), terminals via node-pty (ConPTY on Windows), files, Git, system integration (`desktop.ts`).
- `src/main/shells.ts` and `resources/shell`: which shell a terminal gets, and its startup scripts for PowerShell, bash and zsh. Via invisible OSC sequences (7777) the prompt reports the last command, whether it succeeded, and the current folder. On Enter the shell also reports the exact command line. Your own prompt and startup files are kept.
- `src/main/session.ts` and `src/renderer/src/session.ts`: the session for the next start and the confirmation on close. The shell prints the previous content itself, because ConPTY on Windows clears everything written to the terminal before it starts.
- `src/main/stt.ts`, `src/main/stt-worker.ts` and `src/renderer/src/dictation.ts`: voice input. The UI records at 16 kHz via an AudioWorklet. The main process downloads the model and runs recognition in a separate process (Electron `utilityProcess`), so a crashing graphics driver doesn't take PRSM down with it.
- `src/preload`: the small, typed bridge (`window.prsm`).
- `src/renderer`: the UI (Preact, xterm.js, marked and DOMPurify).

Notes:

- Only one PRSM instance runs at a time. A second start hands its folder over to the open window.
- Parts of the code comments and test output are still in German.

## License

[MIT](LICENSE)

The speech model is not part of this repository. PRSM downloads it on request from Hugging Face ([ggml-org/parakeet-GGUF](https://huggingface.co/ggml-org/parakeet-GGUF)); it is a conversion of [NVIDIA Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
