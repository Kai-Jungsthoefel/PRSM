import type { ComponentChildren } from 'preact';

/**
 * Farbige Symbole für den Dateibaum, damit man Dateitypen auf einen Blick auseinanderhält.
 * Eigene, schlichte Zeichnungen im 16er-Raster: Programmiersprachen als Kürzel auf getönter Fläche,
 * alles andere als kleines Bild (Markdown, JSON, Bilder, Konfiguration …).
 */

type Shape =
  | 'label'
  | 'atom'
  | 'braces'
  | 'hash'
  | 'angle'
  | 'image'
  | 'gear'
  | 'lock'
  | 'terminal'
  | 'git'
  | 'doc'
  | 'archive'
  | 'table'
  | 'db'
  | 'star'
  | 'markdown'
  | 'package'
  | 'key'
  | 'info';

interface Spec {
  /** Name der Art, z. B. für Tests (data-icon) */
  type: string;
  shape: Shape;
  color: string;
  /** Kürzel für shape 'label' */
  text?: string;
}

/** Auf dem dunklen Hintergrund (#1b1e24) gut lesbar und deutlich verschieden im Farbton */
const C = {
  red: '#ec6a5e',
  orange: '#f0814a',
  amber: '#f0b354',
  yellow: '#e8d44d',
  lime: '#a5d65a',
  green: '#4cc38a',
  teal: '#3cc0b4',
  cyan: '#61dafb',
  sky: '#5fb0d8',
  blue: '#4b9cf5',
  purple: '#a77bf3',
  pink: '#e86aa7',
  slate: '#9aa3b2',
  dim: '#6b7380',
  claude: '#e3875f',
  folder: '#8fa1b3',
};

const DEFAULT: Spec = { type: 'file', shape: 'doc', color: C.slate };
const CONFIG: Spec = { type: 'config', shape: 'gear', color: C.slate };
const ENV: Spec = { type: 'env', shape: 'key', color: C.amber };
const GIT: Spec = { type: 'git', shape: 'git', color: C.orange };

const BY_NAME: Record<string, Spec> = {
  'package.json': { type: 'npm', shape: 'package', color: C.red },
  'package-lock.json': { type: 'lockfile', shape: 'lock', color: C.red },
  'tsconfig.json': { type: 'tsconfig', shape: 'gear', color: C.blue },
  'jsconfig.json': { type: 'jsconfig', shape: 'gear', color: C.yellow },
  'readme.md': { type: 'readme', shape: 'info', color: C.sky },
  'claude.md': { type: 'agent', shape: 'star', color: C.claude },
  'agents.md': { type: 'agent', shape: 'star', color: C.claude },
  license: { type: 'license', shape: 'doc', color: C.amber },
  'license.md': { type: 'license', shape: 'doc', color: C.amber },
  'license.txt': { type: 'license', shape: 'doc', color: C.amber },
  '.gitignore': GIT,
  '.gitattributes': GIT,
  '.gitmodules': GIT,
  '.gitkeep': GIT,
  '.editorconfig': CONFIG,
  '.npmrc': CONFIG,
};

const BY_EXT: Record<string, Spec> = {};
function add(exts: string, spec: Spec): void {
  for (const ext of exts.split(' ')) BY_EXT[ext] = spec;
}
add('ts mts cts', { type: 'typescript', shape: 'label', text: 'TS', color: C.blue });
add('tsx', { type: 'react', shape: 'atom', color: C.blue });
add('jsx', { type: 'react', shape: 'atom', color: C.cyan });
add('js mjs cjs', { type: 'javascript', shape: 'label', text: 'JS', color: C.yellow });
add('json jsonc json5', { type: 'json', shape: 'braces', color: C.amber });
add('md markdown mdx', { type: 'markdown', shape: 'markdown', color: C.sky });
add('css', { type: 'css', shape: 'hash', color: C.purple });
add('scss sass less', { type: 'scss', shape: 'hash', color: C.pink });
add('html htm', { type: 'html', shape: 'angle', color: C.orange });
add('xml xsd xsl xaml csproj vbproj props targets resx config', { type: 'xml', shape: 'angle', color: C.teal });
add('svg', { type: 'image', shape: 'image', color: C.amber });
add('png jpg jpeg gif webp bmp ico tif tiff avif', { type: 'image', shape: 'image', color: C.green });
add('ps1 psm1 psd1', { type: 'powershell', shape: 'terminal', color: C.blue });
add('sh bash zsh bat cmd', { type: 'shell', shape: 'terminal', color: C.lime });
add('py pyw ipynb', { type: 'python', shape: 'label', text: 'PY', color: C.sky });
add('cs', { type: 'csharp', shape: 'label', text: 'C#', color: C.purple });
add('vb', { type: 'vb', shape: 'label', text: 'VB', color: C.purple });
add('java kt', { type: 'java', shape: 'label', text: 'J', color: C.red });
add('go', { type: 'go', shape: 'label', text: 'GO', color: C.cyan });
add('rs', { type: 'rust', shape: 'label', text: 'RS', color: C.orange });
add('c h', { type: 'c', shape: 'label', text: 'C', color: C.blue });
add('cpp hpp cc cxx', { type: 'cpp', shape: 'label', text: 'C+', color: C.blue });
add('yml yaml', { type: 'yaml', shape: 'gear', color: C.pink });
add('toml ini conf cfg properties', CONFIG);
add('lock', { type: 'lockfile', shape: 'lock', color: C.slate });
add('txt log', { type: 'text', shape: 'doc', color: C.slate });
add('pdf', { type: 'pdf', shape: 'label', text: 'PDF', color: C.red });
add('doc docx rtf odt', { type: 'word', shape: 'label', text: 'W', color: C.blue });
add('xls xlsx xlsm ods', { type: 'excel', shape: 'label', text: 'X', color: C.green });
add('ppt pptx odp', { type: 'powerpoint', shape: 'label', text: 'P', color: C.orange });
add('csv tsv', { type: 'table', shape: 'table', color: C.green });
add('zip 7z rar tar gz tgz', { type: 'archive', shape: 'archive', color: C.amber });
add('sql sqlite db', { type: 'database', shape: 'db', color: C.teal });
add('pem key crt cer pfx p12', { type: 'key', shape: 'key', color: C.amber });

/** Ordnerfarben für typische Namen; Build-Ausgaben und Abhängigkeiten bleiben gedämpft. */
const FOLDERS: Record<string, string> = {
  src: C.blue,
  source: C.blue,
  lib: C.blue,
  components: C.purple,
  docs: C.sky,
  doc: C.sky,
  scripts: C.lime,
  bin: C.lime,
  tools: C.lime,
  test: C.green,
  tests: C.green,
  __tests__: C.green,
  spec: C.green,
  resources: C.amber,
  assets: C.amber,
  public: C.amber,
  images: C.amber,
  img: C.amber,
  static: C.amber,
  '.git': C.orange,
  '.github': C.slate,
  '.claude': C.claude,
  node_modules: C.dim,
  out: C.dim,
  dist: C.dim,
  build: C.dim,
  coverage: C.dim,
  '.venv': C.dim,
  venv: C.dim,
  __pycache__: C.dim,
  '.next': C.dim,
};

export function fileSpec(name: string): Spec {
  const lower = name.toLowerCase();
  const byName = BY_NAME[lower];
  if (byName) return byName;
  if (/^\.env(\.|$)/.test(lower)) return ENV;
  if (/\.config\.(m?[jt]s|c[jt]s|json)$/.test(lower) || /^\.(eslintrc|prettierrc|babelrc)/.test(lower)) return CONFIG;
  const dot = lower.lastIndexOf('.');
  return (dot > 0 && BY_EXT[lower.slice(dot + 1)]) || DEFAULT;
}

function shape(spec: Spec): ComponentChildren {
  const c = spec.color;
  const line = { fill: 'none', stroke: c, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } as const;
  switch (spec.shape) {
    case 'label': {
      const t = spec.text ?? '';
      const size = t.length >= 3 ? 5.6 : t.length === 2 ? 7.2 : 8.6;
      return (
        <>
          <rect x="0.5" y="2.5" width="15" height="11" rx="2.5" fill={c} fill-opacity="0.2" />
          <text
            x="8"
            y={(8 + size * 0.36).toFixed(2)}
            text-anchor="middle"
            font-size={size}
            font-weight="700"
            letter-spacing="-0.2"
            font-family="'Segoe UI', system-ui, sans-serif"
            fill={c}
          >
            {t}
          </text>
        </>
      );
    }
    case 'atom':
      return (
        <>
          <g {...line} stroke-width="1">
            <ellipse cx="8" cy="8" rx="6.6" ry="2.6" />
            <ellipse cx="8" cy="8" rx="6.6" ry="2.6" transform="rotate(60 8 8)" />
            <ellipse cx="8" cy="8" rx="6.6" ry="2.6" transform="rotate(120 8 8)" />
          </g>
          <circle cx="8" cy="8" r="1.3" fill={c} />
        </>
      );
    case 'braces':
      return (
        <g {...line} stroke-width="1.4">
          <path d="M6 2.5c-1.5 0-2 .6-2 1.8v1.6c0 .9-.5 1.6-1.5 2.1 1 .5 1.5 1.2 1.5 2.1v1.6c0 1.2.5 1.8 2 1.8" />
          <path d="M10 2.5c1.5 0 2 .6 2 1.8v1.6c0 .9.5 1.6 1.5 2.1-1 .5-1.5 1.2-1.5 2.1v1.6c0 1.2-.5 1.8-2 1.8" />
        </g>
      );
    case 'hash':
      return (
        <g {...line} stroke-width="1.4">
          <path d="M6.4 2.5l-1.3 11M11 2.5l-1.3 11M2.8 6h10.7M2.3 10h10.7" />
        </g>
      );
    case 'angle':
      return (
        <g {...line} stroke-width="1.5">
          <path d="M5.2 4L1.6 8l3.6 4M10.8 4l3.6 4-3.6 4" />
          <path d="M9.2 3.2l-2.4 9.6" stroke-width="1.2" />
        </g>
      );
    case 'image':
      return (
        <>
          <g {...line} stroke-width="1.3">
            <rect x="1.5" y="2.5" width="13" height="11" rx="2" />
            <path d="M2.6 12.4l3.7-4.2 2.7 2.9 1.8-1.9 2.6 3.2" />
          </g>
          <circle cx="10.8" cy="5.8" r="1.25" fill={c} />
        </>
      );
    case 'gear':
      return (
        <>
          <g stroke={c} stroke-width="2.1">
            {[0, 45, 90, 135].map((a) => (
              <path key={a} d="M8 1.4v2.4M8 12.2v2.4" transform={`rotate(${a} 8 8)`} />
            ))}
          </g>
          <circle cx="8" cy="8" r="3.9" fill="none" stroke={c} stroke-width="2.3" />
        </>
      );
    case 'lock':
      return (
        <>
          <path d="M5.3 7V5.2a2.7 2.7 0 0 1 5.4 0V7" {...line} stroke-width="1.4" />
          <rect x="3.3" y="7" width="9.4" height="7" rx="1.6" fill={c} />
        </>
      );
    case 'terminal':
      return (
        <>
          <rect x="0.5" y="2.5" width="15" height="11" rx="2.5" fill={c} fill-opacity="0.2" />
          <g {...line} stroke-width="1.5">
            <path d="M4 5.6l2.6 2.4L4 10.4" />
            <path d="M8.3 10.6H12" />
          </g>
        </>
      );
    case 'git':
      return (
        <g {...line} stroke-width="1.4">
          <circle cx="4.6" cy="3.6" r="1.6" />
          <circle cx="4.6" cy="12.4" r="1.6" />
          <circle cx="11.4" cy="5.4" r="1.6" />
          <path d="M4.6 5.2v5.6M11.4 7c0 2.6-6.8 1.4-6.8 3.8" />
        </g>
      );
    case 'doc':
      return (
        <g {...line} stroke-width="1.2">
          <path d="M3.5 1.5h5.8l3.2 3.2v9.8h-9z" />
          <path d="M9.3 1.5v3.2h3.2" />
          <path d="M5.6 8.2h4.8M5.6 10.8h4.8" stroke-opacity="0.7" />
        </g>
      );
    case 'archive':
      return (
        <>
          <g {...line} stroke-width="1.3">
            <rect x="2.5" y="1.8" width="11" height="12.4" rx="1.5" />
            <path d="M8 2v1.6M8 5v1.4M8 7.8v1.2" stroke-width="1.6" />
          </g>
          <rect x="6.6" y="9.6" width="2.8" height="2.6" rx="0.6" fill={c} />
        </>
      );
    case 'table':
      return (
        <g {...line} stroke-width="1.2">
          <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
          <path d="M1.5 6.2h13M1.5 9.8h13M6 2.5v11" />
        </g>
      );
    case 'db':
      return (
        <g {...line} stroke-width="1.3">
          <ellipse cx="8" cy="4" rx="5" ry="2" />
          <path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4" />
          <path d="M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" />
        </g>
      );
    case 'star':
      return (
        <g {...line} stroke-width="1.8">
          {[0, 45, 90, 135].map((a) => (
            <path key={a} d="M8 2v12" transform={`rotate(${a} 8 8)`} />
          ))}
        </g>
      );
    case 'markdown':
      return (
        <g {...line} stroke-width="1.2">
          <rect x="0.8" y="3" width="14.4" height="10" rx="2" />
          <path d="M3.5 10.5v-5l2 2.6 2-2.6v5M11.2 5.5v4.8M9.4 8.6l1.8 1.9 1.8-1.9" stroke-width="1.4" />
        </g>
      );
    case 'package':
      return (
        <g {...line} stroke-width="1.3">
          <path d="M8 1.6l5.6 3.1v6.6L8 14.4l-5.6-3.1V4.7z" />
          <path d="M2.6 4.8L8 7.9l5.4-3.1M8 7.9v6.3" />
        </g>
      );
    case 'key':
      return (
        <g {...line} stroke-width="1.4">
          <circle cx="5" cy="8" r="2.7" />
          <path d="M7.7 8H14M12.2 8v2.3M10.2 8v1.7" />
        </g>
      );
    case 'info':
      return (
        <>
          <circle cx="8" cy="8" r="6.3" {...line} stroke-width="1.3" />
          <path d="M8 7.2v4" {...line} stroke-width="1.6" />
          <circle cx="8" cy="4.9" r="1" fill={c} />
        </>
      );
  }
}

function Folder({ color, open }: { color: string; open: boolean }) {
  if (!open) {
    return (
      <path
        d="M1.5 4.2c0-.66.54-1.2 1.2-1.2h3.4l1.6 1.6h5.6c.66 0 1.2.54 1.2 1.2v6.5c0 .66-.54 1.2-1.2 1.2H2.7c-.66 0-1.2-.54-1.2-1.2z"
        fill={color}
        fill-opacity="0.9"
      />
    );
  }
  return (
    <>
      <path d="M1.5 4.2c0-.66.54-1.2 1.2-1.2h3.4l1.6 1.6h5c.66 0 1.2.54 1.2 1.2v.8H4.4c-.5 0-.95.32-1.1.8L1.5 12.6z" fill={color} fill-opacity="0.55" />
      <path d="M3.4 7.4c.15-.48.6-.8 1.1-.8h10c.5 0 .86.48.72.96l-1.5 5.2c-.15.5-.6.84-1.12.84H1.9c-.27 0-.46-.26-.38-.52z" fill={color} fill-opacity="0.9" />
    </>
  );
}

export function FileIcon({ name, isDir = false, open = false, size = 16 }: { name: string; isDir?: boolean; open?: boolean; size?: number }) {
  const spec = isDir ? null : fileSpec(name);
  return (
    <svg
      class="file-icon"
      data-icon={spec ? spec.type : open ? 'folder-open' : 'folder'}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
    >
      {spec ? shape(spec) : <Folder color={FOLDERS[name.toLowerCase()] ?? C.folder} open={open} />}
    </svg>
  );
}
