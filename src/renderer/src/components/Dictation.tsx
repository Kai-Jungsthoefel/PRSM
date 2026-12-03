import { HOLD_KEY, toggleDictation, useDictation } from '../dictation';
import { IconMic } from './icons';

const mb = (bytes: number): string => Math.round(bytes / 1e6).toLocaleString('de-DE');

/** Sprachpegel (RMS) auf 0…1 für den Balken; Sprache liegt grob zwischen 0,02 und 0,3. */
const levelScale = (rms: number): number => Math.min(1, Math.sqrt(rms) * 2.2);

function formatSeconds(s: number): string {
  const whole = Math.floor(s);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** 🎤 in der Tableiste: klicken startet, noch einmal klicken fügt ein. */
export function MicButton() {
  const d = useDictation();
  const recording = d.phase === 'recording';
  const busy = d.phase === 'transcribing' || d.phase === 'setup';
  return (
    <button
      // nimmt dem Terminal den Fokus nicht weg
      onMouseDown={(e) => e.preventDefault()}
      class={'pane-btn mic' + (recording ? ' recording' : '') + (busy ? ' busy' : '')}
      title={recording ? 'Aufnahme beenden und Text einfügen (Esc bricht ab)' : `Spracheingabe: klicken oder die ${HOLD_KEY} gedrückt halten`}
      onClick={toggleDictation}
    >
      <IconMic size={14} />
    </button>
  );
}

/** Schwebende Anzeige unten: Aufnahme mit Pegel, Erkennung, Einrichtung. */
export function DictationIndicator() {
  const d = useDictation();
  if (d.phase === 'setup') {
    const p = d.setup;
    const pct = p && p.total ? Math.floor((p.received / p.total) * 100) : 0;
    return (
      <div class="dictation setup">
        <span class="dictation-spinner" />
        <span class="dictation-text">Spracheingabe wird eingerichtet: lade das Sprachmodell …</span>
        <span class="dictation-bar">
          <span style={{ width: `${pct}%` }} />
        </span>
        {p && p.total > 0 && (
          <span class="dictation-meta">
            {pct} % · {mb(p.received)} von {mb(p.total)} MB
          </span>
        )}
      </div>
    );
  }
  if (d.phase === 'transcribing') {
    return (
      <div class="dictation busy">
        <span class="dictation-spinner" />
        <span class="dictation-text">Wird erkannt …</span>
        <span class="dictation-meta">→ {d.targetLabel}</span>
      </div>
    );
  }
  if (d.phase !== 'recording') return null;
  return (
    <div class="dictation recording">
      <span class="dictation-dot" />
      <span class="dictation-text">Aufnahme {formatSeconds(d.seconds)}</span>
      <span class="dictation-level">
        <span style={{ transform: `scaleX(${levelScale(d.level)})` }} />
      </span>
      <span class="dictation-meta">
        → {d.targetLabel} · {d.via === 'key' ? 'loslassen fügt ein' : 'klicken fügt ein, Esc bricht ab'}
      </span>
    </div>
  );
}
