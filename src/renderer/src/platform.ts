/**
 * The operating system in the renderer: paths, shortcuts and names that differ per system.
 * Reads window.prsm directly instead of going through ./api, so modules like paths.ts also run in
 * tests without Electron (scripts/check-md.mjs); there it counts as Windows.
 */
const bridge = (globalThis as { prsm?: { platform?: string } }).prsm;

/** like process.platform: win32, darwin, linux */
export const PLATFORM: string = bridge?.platform ?? 'win32';
export const IS_WINDOWS = PLATFORM === 'win32';
export const IS_MAC = PLATFORM === 'darwin';

/** What the file manager is called, for “Show in …” */
export const FILE_MANAGER = IS_WINDOWS ? 'Explorer' : IS_MAC ? 'Finder' : 'file manager';

/** The key for app shortcuts: Ctrl on Windows and Linux, ⌘ on the Mac (there Ctrl stays with the shell, e.g. Ctrl+C). */
export function isMod(e: { ctrlKey: boolean; metaKey: boolean }): boolean {
  return IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

const WINDOWS_NAMES: Record<string, string> = { Mod: 'Ctrl', Ctrl: 'Ctrl', Shift: 'Shift', Alt: 'Alt' };
const MAC_ORDER: [string, string][] = [
  ['Ctrl', '⌃'],
  ['Alt', '⌥'],
  ['Shift', '⇧'],
  ['Mod', '⌘'],
];

/**
 * A shortcut for display. Mod is Ctrl or ⌘:
 *   keys('Mod+Shift+P') → “Ctrl+Shift+P”, on the Mac “⇧⌘P”
 */
export function keys(spec: string): string {
  const parts = spec.split('+');
  const key = parts.pop() ?? '';
  if (!IS_MAC) return [...parts.map((p) => WINDOWS_NAMES[p] ?? p), key].join('+');
  const mods = MAC_ORDER.filter(([name]) => parts.includes(name))
    .map(([, symbol]) => symbol)
    .join('');
  return mods + (key.length > 3 ? ' ' + key : key);
}
