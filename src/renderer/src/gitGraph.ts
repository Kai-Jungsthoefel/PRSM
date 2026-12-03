import type { GitCommit, GitRef } from '../../shared/types';

export const LANE_COLORS = ['#4c8dff', '#3fb96b', '#f08a3c', '#a371f7', '#e5534b', '#2fbfc9', '#d9b02a', '#e1609f'];

export interface GraphRow {
  commit: GitCommit;
  /** Spalte des Commit-Punkts */
  col: number;
  color: number;
  /** Linien, die ohne Halt durch die Zeile laufen */
  through: { col: number; color: number }[];
  /** Linien von oben in den Punkt (Kinder dieses Commits) */
  into: { from: number; color: number }[];
  /** Linien vom Punkt nach unten (Eltern) */
  out: { to: number; color: number }[];
}

export interface Graph {
  rows: GraphRow[];
  lanes: number;
}

/**
 * Verteilt Commits auf Spalten („Lanes“). Erwartet die Reihenfolge von
 * `git log --date-order`: Kinder stehen immer vor ihren Eltern.
 */
export function buildGraph(commits: GitCommit[]): Graph {
  const lanes: (string | null)[] = [];
  const colors: number[] = [];
  let nextColor = 0;
  let maxLanes = 1;
  const rows: GraphRow[] = [];

  const freeLane = (avoid = -1): number => {
    const i = lanes.findIndex((l, j) => l === null && j !== avoid);
    if (i >= 0) return i;
    lanes.push(null);
    colors.push(0);
    return lanes.length - 1;
  };

  for (const commit of commits) {
    let col = lanes.indexOf(commit.hash);
    if (col < 0) {
      // neue Spitze eines Branches
      col = freeLane();
      colors[col] = nextColor++ % LANE_COLORS.length;
    }
    const color = colors[col]!;

    const into: GraphRow['into'] = [];
    lanes.forEach((h, j) => {
      if (h === commit.hash) {
        into.push({ from: j, color: colors[j]! });
        lanes[j] = null;
      }
    });

    const through: GraphRow['through'] = [];
    lanes.forEach((h, j) => {
      if (h !== null) through.push({ col: j, color: colors[j]! });
    });

    const out: GraphRow['out'] = [];
    const [first, ...others] = commit.parents;
    if (first) {
      lanes[col] = first;
      colors[col] = color;
      out.push({ to: col, color });
    }
    for (const parent of others) {
      let k = lanes.indexOf(parent);
      if (k < 0) {
        k = freeLane(col);
        lanes[k] = parent;
        colors[k] = nextColor++ % LANE_COLORS.length;
      }
      out.push({ to: k, color: colors[k]! });
    }

    while (lanes.length > 0 && lanes[lanes.length - 1] === null) {
      lanes.pop();
      colors.pop();
    }
    const width = Math.max(col, ...through.map((t) => t.col), ...into.map((i) => i.from), ...out.map((o) => o.to)) + 1;
    maxLanes = Math.max(maxLanes, width);
    rows.push({ commit, col, color, through, into, out });
  }
  return { rows, lanes: maxLanes };
}

/** Fasst lokalen Branch und gleichnamigen Remote-Branch auf demselben Commit zusammen. */
export interface RefBadge {
  kind: GitRef['kind'];
  name: string;
  /** lokaler Branch ist auf dem Server auf demselben Stand */
  synced: boolean;
}

export function refBadges(refs: GitRef[]): RefBadge[] {
  const remotes = refs.filter((r) => r.kind === 'remote').map((r) => r.name);
  const used = new Set<string>();
  const badges: RefBadge[] = [];
  for (const ref of refs) {
    if (ref.kind === 'head' || ref.kind === 'branch') {
      const remote = remotes.find((r) => r.slice(r.indexOf('/') + 1) === ref.name);
      if (remote) used.add(remote);
      badges.push({ kind: ref.kind, name: ref.name, synced: !!remote });
    }
  }
  for (const ref of refs) {
    if (ref.kind === 'remote' && !used.has(ref.name)) badges.push({ kind: 'remote', name: ref.name, synced: false });
  }
  for (const ref of refs) if (ref.kind === 'tag') badges.push({ kind: 'tag', name: ref.name, synced: false });
  return badges;
}

export function relativeTime(unixSeconds: number): string {
  const s = Math.max(0, Math.round(Date.now() / 1000 - unixSeconds));
  if (s < 60) return 'gerade eben';
  if (s < 3600) return `vor ${Math.round(s / 60)} Min.`;
  if (s < 86400) return `vor ${Math.round(s / 3600)} Std.`;
  const days = Math.round(s / 86400);
  if (days === 1) return 'gestern';
  if (days < 7) return `vor ${days} Tagen`;
  const date = new Date(unixSeconds * 1000);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString('de-DE', sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

export function initials(name: string): string {
  const parts = name.trim().split(/[\s._-]+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}

export function avatarColor(key: string): string {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return LANE_COLORS[h % LANE_COLORS.length]!;
}
