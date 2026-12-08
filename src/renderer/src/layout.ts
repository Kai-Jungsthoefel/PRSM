/** Kachel-Layout eines Tabs: ein Baum aus Teilungen, an den Blättern stehen Ansichten. */

export type DiffSource = { type: 'file'; file: string; untracked: boolean } | { type: 'commit'; hash: string; subject: string };

export type View =
  | { kind: 'terminal'; id: string }
  | { kind: 'file'; id: string; path: string }
  | { kind: 'diff'; id: string; source: DiffSource }
  | { kind: 'history'; id: string; selected?: string }
  /** HTML file (absolute path) or local dev server (http://localhost:…), see components/WebView.tsx */
  | { kind: 'web'; id: string; target: string; title?: string };

export interface LeafNode {
  type: 'leaf';
  view: View;
}

export interface SplitNode {
  type: 'split';
  /** row = nebeneinander, column = untereinander */
  dir: 'row' | 'column';
  children: LayoutNode[];
  /** relative Größen der Kinder */
  sizes: number[];
}

export type LayoutNode = LeafNode | SplitNode;

export type Side = 'left' | 'right' | 'top' | 'bottom';

export function leaf(view: View): LeafNode {
  return { type: 'leaf', view };
}

export function viewsOf(node: LayoutNode): View[] {
  return node.type === 'leaf' ? [node.view] : node.children.flatMap(viewsOf);
}

export function findLeaf(node: LayoutNode, viewId: string): LeafNode | undefined {
  if (node.type === 'leaf') return node.view.id === viewId ? node : undefined;
  for (const child of node.children) {
    const found = findLeaf(child, viewId);
    if (found) return found;
  }
  return undefined;
}

/** Verschachtelte Teilungen in dieselbe Richtung zu einer zusammenfassen. */
function normalize(node: SplitNode): LayoutNode {
  const children: LayoutNode[] = [];
  const sizes: number[] = [];
  node.children.forEach((child, i) => {
    const size = node.sizes[i] ?? 1;
    if (child.type === 'split' && child.dir === node.dir) {
      const total = child.sizes.reduce((a, b) => a + b, 0) || 1;
      child.children.forEach((cc, j) => {
        children.push(cc);
        sizes.push((size * (child.sizes[j] ?? 1)) / total);
      });
    } else {
      children.push(child);
      sizes.push(size);
    }
  });
  if (children.length === 1) return children[0]!;
  return { type: 'split', dir: node.dir, children, sizes };
}

/** Entfernt eine Ansicht; gibt null zurück, wenn nichts übrig bleibt. */
export function removeView(node: LayoutNode, viewId: string): LayoutNode | null {
  if (node.type === 'leaf') return node.view.id === viewId ? null : node;
  const children: LayoutNode[] = [];
  const sizes: number[] = [];
  node.children.forEach((child, i) => {
    const rest = removeView(child, viewId);
    if (rest) {
      children.push(rest);
      sizes.push(node.sizes[i] ?? 1);
    }
  });
  if (children.length === 0) return null;
  return normalize({ type: 'split', dir: node.dir, children, sizes });
}

/** Setzt einen Knoten neben die Zielansicht (links/rechts/oben/unten). */
export function insertBeside(node: LayoutNode, targetId: string, add: LayoutNode, side: Side): LayoutNode {
  const dir = side === 'left' || side === 'right' ? 'row' : 'column';
  const before = side === 'left' || side === 'top';
  if (node.type === 'leaf') {
    if (node.view.id !== targetId) return node;
    return normalize({ type: 'split', dir, children: before ? [add, node] : [node, add], sizes: [1, 1] });
  }
  const index = node.children.findIndex((c) => c.type === 'leaf' && c.view.id === targetId);
  if (index >= 0 && node.dir === dir) {
    const children = [...node.children];
    const sizes = [...node.sizes];
    const half = (sizes[index] ?? 1) / 2;
    sizes[index] = half;
    const at = before ? index : index + 1;
    children.splice(at, 0, add);
    sizes.splice(at, 0, half);
    return normalize({ type: 'split', dir, children, sizes });
  }
  return normalize({ ...node, children: node.children.map((c) => insertBeside(c, targetId, add, side)) });
}
