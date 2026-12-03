import type { GitFile, GitRef } from '../../../shared/types';
import { avatarColor, initials, LANE_COLORS, refBadges, type GraphRow } from '../gitGraph';
import { IconBranch, IconCloud, IconCommit, IconTag } from './icons';

const BG = '#15171c';

export function GraphCell({ row, lanes, laneW = 16, rowH = 30, isHead = false }: { row: GraphRow; lanes: number; laneW?: number; rowH?: number; isHead?: boolean }) {
  const x = (c: number): number => c * laneW + laneW / 2 + 2;
  const mid = rowH / 2;
  const color = (i: number): string => LANE_COLORS[i % LANE_COLORS.length]!;
  const width = lanes * laneW + 4;
  const cx = x(row.col);
  const merge = row.commit.parents.length > 1;
  return (
    <svg class="graph-cell" width={width} height={rowH} viewBox={`0 0 ${width} ${rowH}`}>
      <g fill="none" stroke-width="2" stroke-linecap="round">
        {row.through.map((t) => (
          <line key={'t' + t.col} x1={x(t.col)} y1={0} x2={x(t.col)} y2={rowH} stroke={color(t.color)} />
        ))}
        {row.into.map((i) =>
          i.from === row.col ? (
            <line key={'i' + i.from} x1={cx} y1={0} x2={cx} y2={mid} stroke={color(i.color)} />
          ) : (
            <path key={'i' + i.from} d={`M ${x(i.from)} 0 C ${x(i.from)} ${mid * 0.6}, ${cx} ${mid * 0.4}, ${cx} ${mid}`} stroke={color(i.color)} />
          ),
        )}
        {row.out.map((o) =>
          o.to === row.col ? (
            <line key={'o' + o.to} x1={cx} y1={mid} x2={cx} y2={rowH} stroke={color(o.color)} />
          ) : (
            <path key={'o' + o.to} d={`M ${cx} ${mid} C ${cx} ${mid * 1.6}, ${x(o.to)} ${mid * 1.4}, ${x(o.to)} ${rowH}`} stroke={color(o.color)} />
          ),
        )}
      </g>
      {isHead && <circle cx={cx} cy={mid} r={7.5} fill="none" stroke={color(row.color)} stroke-width="1.5" />}
      {merge ? (
        <circle cx={cx} cy={mid} r={4.5} fill={BG} stroke={color(row.color)} stroke-width="2.2" />
      ) : (
        <circle cx={cx} cy={mid} r={isHead ? 4.5 : 4.5} fill={color(row.color)} stroke={BG} stroke-width="1.5" />
      )}
    </svg>
  );
}

export function RefBadges({ refs }: { refs: GitRef[] }) {
  return (
    <>
      {refBadges(refs).map((b) => {
        const title =
          b.kind === 'head'
            ? `aktueller Branch ${b.name}${b.synced ? ' – auf dem Server auf demselben Stand' : ''}`
            : b.kind === 'branch'
              ? `Branch ${b.name}${b.synced ? ' – auf dem Server auf demselben Stand' : ''}`
              : b.kind === 'remote'
                ? `Branch auf dem Server: ${b.name}`
                : `Tag ${b.name}`;
        return (
          <span key={b.kind + b.name} class={'ref ref-' + b.kind} title={title}>
            {b.kind === 'tag' ? <IconTag size={11} /> : b.kind === 'remote' ? <IconCloud size={11} /> : b.name === 'HEAD' ? <IconCommit size={11} /> : <IconBranch size={11} />}
            <span class="ref-name">{b.name}</span>
            {b.synced && <IconCloud size={11} class="ref-sync" />}
          </span>
        );
      })}
    </>
  );
}

export function Avatar({ name, email, size = 20 }: { name: string; email: string; size?: number }) {
  return (
    <span class="avatar" style={{ background: avatarColor(email || name), width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.42)}px` }} title={`${name} <${email}>`}>
      {initials(name)}
    </span>
  );
}

function lineClass(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---')) return 'meta';
  if (line.startsWith('+')) return 'add';
  if (line.startsWith('-')) return 'del';
  if (line.startsWith('@@')) return 'hunk';
  if (/^(diff |index |commit |Autor:|Datum:|new file|deleted file|similarity|rename |Neue Datei:)/.test(line)) return 'meta';
  return '';
}

export function DiffText({ text }: { text: string | null }) {
  if (text === null) return <div class="diff-empty">Lade …</div>;
  if (text.trim() === '') return <div class="diff-empty">Keine Unterschiede.</div>;
  return (
    <>
      {text.split('\n').map((line, i) => (
        <div key={i} class={'diff-line ' + lineClass(line)}>
          {line || ' '}
        </div>
      ))}
    </>
  );
}

/** Buchstabe, Farbe und Beschreibung einer nicht committeten Datei (Git-Bereich und Dateibaum). */
export function statusLetter(f: GitFile): { letter: string; cls: string; label: string } {
  if (f.index === '?' && f.work === '?') return { letter: 'N', cls: 'added', label: 'neu (noch nicht in Git)' };
  const c = f.index !== ' ' ? f.index : f.work;
  switch (c) {
    case 'M':
      return { letter: 'M', cls: 'modified', label: 'geändert' };
    case 'A':
      return { letter: 'A', cls: 'added', label: 'hinzugefügt' };
    case 'D':
      return { letter: 'D', cls: 'deleted', label: 'gelöscht' };
    case 'R':
      return { letter: 'R', cls: 'renamed', label: 'umbenannt' };
    case 'U':
      return { letter: '!', cls: 'deleted', label: 'Konflikt' };
    default:
      return { letter: c, cls: '', label: c };
  }
}

export function statusInfo(status: string): { label: string; cls: string; letter: string } {
  switch (status) {
    case 'A':
      return { label: 'hinzugefügt', cls: 'added', letter: 'A' };
    case 'D':
      return { label: 'gelöscht', cls: 'deleted', letter: 'D' };
    case 'R':
      return { label: 'umbenannt', cls: 'renamed', letter: 'R' };
    case 'C':
      return { label: 'kopiert', cls: 'renamed', letter: 'C' };
    case 'M':
      return { label: 'geändert', cls: 'modified', letter: 'M' };
    default:
      return { label: status, cls: '', letter: status };
  }
}
