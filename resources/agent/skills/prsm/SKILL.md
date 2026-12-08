---
name: prsm
description: Use when running inside PRSM (environment variable PRSM=1), the desktop app with terminal tabs per project. Covers starting dev servers and other long-running commands in their own PRSM terminal tab, reading and waiting for their output, showing the user HTML pages in a PRSM tab that reload live – previews, mockups, and pages where the user reviews, rates or picks options at their own pace and the page saves the choices as JSON – taking screenshots and reading console errors of such pages to check your work, and notifying the user.
---

# PRSM

PRSM is the terminal app you are running in. It can open terminals and show HTML pages as tabs next to yours. Check `PRSM=1` in the environment; outside PRSM none of this works.

Two ways to reach it, with the same functions:

- **MCP tools** of the server `prsm`: `terminal_open`, `terminal_list`, `terminal_read`, `terminal_wait`, `terminal_send`, `terminal_stop`, `terminal_close`, `view_open`, `view_list`, `view_close`, `view_screenshot`, `view_errors`, `notify`.
- **The command `prsm`** in your shell (`prsm help`). Use it if the MCP tools are not available.

New tabs open in the background with a dot on the tab, so the user keeps typing where they are. Pass `focus` (`--focus`) only when the user asked to see something right now. `placement: "right"` (`--right`) shows it beside your own terminal instead.

## Long-running commands

Don't run dev servers, watchers or anything that never ends in your own shell. Give them their own terminal:

```sh
prsm terminal open --title "dev server" npm run dev      # prints the terminal ID
prsm terminal wait <ID> --for "ready|Local:" --timeout 60  # regex, case-insensitive
prsm terminal read <ID> --lines 50                         # what the user sees, as text
```

`terminal wait` without `--for` waits until the command finishes (e.g. a build). It returns early when the command ends, with its last lines, so a crash shows up instead of a timeout.

You may read every terminal of the project, e.g. the user's own dev server when they ask about an error there. `send`, `stop` and `close` only work on terminals an agent opened. The user's terminals and other agents' sessions are off limits; ask the user instead.

## Showing HTML pages

```sh
prsm open path/to/page.html --right     # or: prsm open http://localhost:5173
```

- The page reloads by itself whenever its HTML or anything it loaded (CSS, JS, images, fetched JSON) changes. Just edit the file; never open it again.
- Paths relative to the page work. `/…` and `../…` reach up to the project folder, not further.
- Only files and local dev servers (`http://localhost:…`, `http://127.0.0.1:…`) can be shown.
- Keep throwaway pages out of git: e.g. put them in `.prsm/<name>/` in the project and add `.prsm/` to `.git/info/exclude`, unless the user wants to keep them.

## Check what you built

Look at a page yourself before you show it to the user, and after you change it:

```sh
prsm screenshot path/to/page.html            # or a view ID, or http://localhost:5173
prsm screenshot page.html --full --width 390 # the whole page, at phone width
prsm view errors <view ID>                   # console errors and missing files of an open view
```

- The screenshot renders the page in a window of its own that the user never sees; their tabs stay as they are. It prints the PNG's path (the MCP tool `view_screenshot` returns the image itself) and the console errors and missing files while loading.
- `view errors` lists what happened since the page last loaded. It reloads whenever you change its files, so check it after each change.

## Telling the user

PRSM notices by itself when you fall quiet after working and marks your tab for the user. For a message of your own, e.g. after a long task or when a page waits for their review:

```sh
prsm notify "Rating page ready: 6 icon variants"
```

It puts a dot on your tab and a badge on the project, and shows a desktop notification while PRSM is in the background. Don't wait for an answer; carry on or end your turn.

## Pages where the user chooses or rates

The user reviews such pages whenever it suits them, often while you keep working on something else. **Never wait or poll for them.** The page stores the choices as a file; read it when you need it or when the user says they are done.

Inside PRSM every page has `window.prsm`:

- `await prsm.save(name, data)` writes `<name>.json` next to the page. Call it on every change, not only on a "Submit" button: the file is then always current.
- `await prsm.load(name)` reads it back (`null` if it doesn't exist yet). Call it when the page loads: if you change the page while the user is halfway through, it reloads and their choices come back.
- Saving these files doesn't reload the page.
- Downloads (`<a download>`, also created in JavaScript) land as a file next to the page, without a dialog. The page's own HTML, JS and CSS are never overwritten.
- `localStorage` works too and survives restarts.

Fall back to `localStorage` when `window.prsm` is missing, so the page also works in a normal browser.

PRSM's colors are available as CSS variables: `--prsm-bg`, `--prsm-surface`, `--prsm-surface-2`, `--prsm-border`, `--prsm-text`, `--prsm-text-strong`, `--prsm-muted`, `--prsm-accent` (the project color), `--prsm-green`, `--prsm-red`, `--prsm-yellow`, `--prsm-font`, `--prsm-mono`. Without its own background a page is white, like in a browser.

### Template

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Pick a variant</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; padding: 24px; background: var(--prsm-bg, #15171c); color: var(--prsm-text, #ddd); font: 14px/1.5 var(--prsm-font, system-ui); }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 16px; }
  .card { background: var(--prsm-surface, #1b1e24); border: 1px solid var(--prsm-border, #2a2f38); border-radius: 8px; padding: 12px; }
  .card.picked { border-color: var(--prsm-accent, #4c8dff); }
  button { cursor: pointer; }
</style>
</head>
<body>
<h1>Pick a variant</h1>
<div class="grid" id="grid"></div>
<script>
const NAME = 'choices';
const items = [{ id: 'a', label: 'Variant A' }, { id: 'b', label: 'Variant B' }];
let state = { ratings: {}, note: '' };

const store = window.prsm ?? {
  save: async (name, data) => localStorage.setItem(name, JSON.stringify(data)),
  load: async (name) => JSON.parse(localStorage.getItem(name) ?? 'null'),
};

function render() {
  document.getElementById('grid').innerHTML = items.map((it) => `
    <div class="card ${state.ratings[it.id] ? 'picked' : ''}">
      <h3>${it.label}</h3>
      ${[1, 2, 3, 4, 5].map((n) => `<button data-id="${it.id}" data-n="${n}">${n <= (state.ratings[it.id] ?? 0) ? '★' : '☆'}</button>`).join('')}
    </div>`).join('');
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-id]');
  if (!b) return;
  state.ratings[b.dataset.id] = Number(b.dataset.n);
  render();
  store.save(NAME, state);
});

store.load(NAME).then((saved) => { if (saved) state = saved; render(); });
</script>
</body>
</html>
```
