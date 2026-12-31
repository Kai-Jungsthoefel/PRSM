import { useEffect, useReducer } from 'preact/hooks';
import type { SttProgress } from '../../shared/types';
import { api } from './api';
import workletUrl from './recorder-worklet.js?url&no-inline';
import { activeTab, focusedView, openDialog, showToast, state, workspaceOf } from './store';
import { getSession, type TerminalSession } from './terminals';

/**
 * Spracheingabe: rechte Strg-Taste halten (Mac: rechte ⌥-Taste) oder 🎤 klicken, sprechen, loslassen.
 * Der erkannte Text landet im fokussierten Eingabefeld oder im aktiven Terminal, wie eingefügt
 * und ohne Enter: In der Shell läuft nichts, was man nicht vorher gesehen hat.
 */

const IS_MAC = api.platform === 'darwin';
/** Die Taste zum Halten. Mac-Tastaturen haben meist keine rechte Strg-Taste, dafür eine rechte Wahltaste. */
const HOLD_CODE = IS_MAC ? 'AltRight' : 'ControlRight';
export const HOLD_KEY = IS_MAC ? 'right ⌥ key' : 'right Ctrl key';

const RATE = 16000;
/** so lange muss die Taste allein gehalten werden, bevor die Aufnahme beginnt */
const HOLD_MS = 250;
/** nach dem Loslassen noch kurz weiter aufnehmen, damit die letzte Silbe nicht fehlt */
const TAIL_MS = 200;
/** Mikrofon nach einem Diktat kurz offen halten, damit das nächste sofort beginnt */
const KEEP_OPEN_MS = 15_000;
const MAX_SECONDS = 300;

export type DictationPhase = 'idle' | 'arming' | 'recording' | 'transcribing' | 'setup';

type Target = { kind: 'field'; el: HTMLInputElement | HTMLTextAreaElement } | { kind: 'terminal'; session: TerminalSession };

export interface DictationState {
  phase: DictationPhase;
  via: 'key' | 'button';
  /** the microphone delivers sound; opening it can take a moment, and until then nothing is recorded */
  live: boolean;
  /** Pegel (RMS) für die Anzeige */
  level: number;
  seconds: number;
  /** wohin der Text geht, für die Anzeige */
  targetLabel: string;
  setup: SttProgress | null;
}

export const dictation: DictationState = { phase: 'idle', via: 'key', live: false, level: 0, seconds: 0, targetLabel: '', setup: null };

/** null = noch nicht gefragt */
let installed: boolean | null = null;
let target: Target | null = null;
let armTimer: ReturnType<typeof setTimeout> | undefined;
/** wird bei jedem Start und Abbruch hochgezählt, damit verspätete Rückmeldungen ins Leere laufen */
let runId = 0;
/** the key was pressed again while the last dictation was still being recognized: the next one follows at once */
let again = false;
/** finish() has taken the recording: samples from now on belong to the next dictation */
let taken = false;

// ---------------------------------------------------------------- Anzeige

const listeners = new Set<() => void>();
let emitQueued = false;

function emit(): void {
  for (const l of listeners) l();
}

/** für den Pegel: höchstens einmal pro Bild neu zeichnen */
function emitSoon(): void {
  if (emitQueued) return;
  emitQueued = true;
  requestAnimationFrame(() => {
    emitQueued = false;
    emit();
  });
}

/** Eigene Abos statt des Stores: Der Pegel ändert sich oft und soll nicht die ganze App neu zeichnen. */
export function useDictation(): DictationState {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    const l = (): void => force(0);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return dictation;
}

export function isSttInstalled(): boolean {
  return installed === true;
}

function errorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

// ---------------------------------------------------------------- Mikrofon

interface Mic {
  stream: MediaStream;
  ctx: AudioContext;
  node: AudioWorkletNode;
}

let mic: Mic | null = null;
let micOpening: Promise<Mic> | null = null;
let closeTimer: ReturnType<typeof setTimeout> | undefined;
let capturing = false;
let chunks: Float32Array[] = [];
let capturedFrames = 0;
let flushWaiter: (() => void) | null = null;

/** Unplugged or stopped by the system (e.g. after standby)? Such a microphone stays silent for good. */
function isUsable(m: Mic): boolean {
  return m.ctx.state === 'running' && m.stream.getAudioTracks().every((t) => t.readyState === 'live');
}

function openMic(): Promise<Mic> {
  if (mic && isUsable(mic)) return Promise.resolve(mic);
  if (mic) releaseMic(mic);
  micOpening ??= (async () => {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    try {
      // Chromium rechnet das Mikrofon selbst auf 16 kHz um; falls nicht, machen wir das am Ende
      let ctx = new AudioContext({ sampleRate: RATE });
      let source: MediaStreamAudioSourceNode;
      try {
        source = ctx.createMediaStreamSource(stream);
      } catch {
        await ctx.close();
        ctx = new AudioContext();
        source = ctx.createMediaStreamSource(stream);
      }
      await ctx.audioWorklet.addModule(workletUrl);
      const node = new AudioWorkletNode(ctx, 'prsm-recorder', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
      node.port.onmessage = (e: MessageEvent<Float32Array | string>) => onSamples(e.data, ctx.sampleRate);
      source.connect(node);
      await ctx.resume();
      mic = { stream, ctx, node };
      scheduleClose();
      return mic;
    } catch (err) {
      for (const t of stream.getTracks()) t.stop();
      throw err;
    }
  })().finally(() => {
    micOpening = null;
  });
  return micOpening;
}

function onSamples(data: Float32Array | string, rate: number): void {
  if (data === 'flushed') {
    flushWaiter?.();
    flushWaiter = null;
    return;
  }
  if (typeof data === 'string' || !capturing) return;
  chunks.push(data);
  capturedFrames += data.length;
  // while the device starts up, the audio thread already delivers blocks of pure zeros
  if (!dictation.live) dictation.live = capturedFrames >= rate || data.some((v) => v !== 0);
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i]! * data[i]!;
  dictation.level = dictation.level * 0.5 + Math.sqrt(sum / Math.max(1, data.length)) * 0.5;
  dictation.seconds = capturedFrames / rate;
  if (dictation.phase === 'recording') {
    emitSoon();
    if (dictation.seconds >= MAX_SECONDS) void finish();
  }
}

/** Holt die letzten Samples aus dem Audio-Thread. */
function flushMic(m: Mic): Promise<void> {
  return new Promise((resolve) => {
    flushWaiter = resolve;
    m.node.port.postMessage('flush');
    setTimeout(resolve, 300);
  });
}

function scheduleClose(): void {
  clearTimeout(closeTimer);
  closeTimer = setTimeout(closeMic, KEEP_OPEN_MS);
}

function closeMic(): void {
  if (!mic) return;
  if (dictation.phase !== 'idle' && dictation.phase !== 'setup') return scheduleClose();
  releaseMic(mic);
}

function releaseMic(m: Mic): void {
  for (const t of m.stream.getTracks()) t.stop();
  void m.ctx.close();
  if (mic === m) mic = null;
}

function micError(err: unknown): string {
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError') return 'No access to the microphone. Windows Settings → Privacy → Microphone: allow desktop apps.';
  if (name === 'NotFoundError') return 'No microphone found.';
  if (name === 'NotReadableError') return 'The microphone is in use by another program.';
  return 'Microphone: ' + errorText(err);
}

// ---------------------------------------------------------------- Audio aufbereiten

function concat(parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Einfaches Heruntertakten mit Mittelwert als Tiefpass; für Sprache reicht das. */
function resample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  const width = Math.max(1, Math.round(ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    let sum = 0;
    let n = 0;
    for (let j = start; j < start + width && j < input.length; j++, n++) sum += input[j]!;
    out[i] = n ? sum / n : 0;
  }
  return out;
}

/** Mindestens 150 ms, die lauter als Rauschen sind? Sonst erfindet Whisper gern Sätze. */
function hasSpeech(audio: Float32Array): boolean {
  const frame = 480; // 30 ms
  let loud = 0;
  for (let i = 0; i + frame <= audio.length; i += frame) {
    let sum = 0;
    for (let j = i; j < i + frame; j++) sum += audio[j]! * audio[j]!;
    if (Math.sqrt(sum / frame) > 0.012) loud++;
  }
  return loud >= 5;
}

/** Leise Aufnahmen anheben (höchstens 10-fach). */
function normalize(audio: Float32Array): Float32Array {
  let peak = 0;
  for (let i = 0; i < audio.length; i++) peak = Math.max(peak, Math.abs(audio[i]!));
  if (peak === 0 || peak >= 0.7) return audio;
  const gain = Math.min(10, 0.9 / peak);
  return audio.map((v) => v * gain);
}

// ---------------------------------------------------------------- Ziel

function resolveTarget(): Target | null {
  const el = document.activeElement;
  if (el instanceof HTMLTextAreaElement && !el.classList.contains('xterm-helper-textarea') && !el.readOnly && !el.disabled) return { kind: 'field', el };
  if (el instanceof HTMLInputElement && /^(text|search|url|email)$/.test(el.type) && !el.readOnly && !el.disabled) return { kind: 'field', el };
  const ws = state.activeProjectId ? workspaceOf(state.activeProjectId) : undefined;
  const tab = ws && activeTab(ws);
  const view = tab && focusedView(tab);
  const session = view?.kind === 'terminal' ? getSession(view.id) : undefined;
  return session && !session.exited ? { kind: 'terminal', session } : null;
}

function insert(t: Target | null, text: string): void {
  if (t?.kind === 'field' && t.el.isConnected) {
    const el = t.el;
    const start = el.selectionStart ?? el.value.length;
    const before = el.value.slice(0, start);
    const chunk = (before && !/\s$/.test(before) ? ' ' : '') + text;
    // execCommand löst ein echtes input-Ereignis aus, und Strg+Z macht es rückgängig
    if (document.activeElement === el && document.execCommand('insertText', false, chunk)) return;
    el.setRangeText(chunk, start, el.selectionEnd ?? start, 'end');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  if (t?.kind === 'terminal' && !t.session.exited && getSession(t.session.id)) {
    // Leerzeichen dahinter, damit ein zweites Diktat nicht am ersten klebt
    t.session.paste(text + ' ');
    return;
  }
  api.clipboardWrite(text);
  showToast('The target is gone. The recognized text is on the clipboard.');
}

// ---------------------------------------------------------------- Ablauf

function reset(): void {
  clearTimeout(armTimer);
  capturing = false;
  again = false;
  chunks = [];
  target = null;
  dictation.phase = 'idle';
  dictation.live = false;
  dictation.level = 0;
  dictation.seconds = 0;
  emit();
  if (mic) scheduleClose();
}

function cancel(): void {
  runId++;
  reset();
}

function arm(via: 'key' | 'button'): void {
  if (dictation.phase !== 'idle') return;
  const run = ++runId;
  dictation.via = via;
  dictation.phase = 'arming';
  clearTimeout(closeTimer);
  chunks = [];
  capturedFrames = 0;
  // schon beim Drücken: Mikrofon öffnen und Modell laden, bevor die Aufnahme offiziell beginnt
  if (installed) startCapture(run);
  if (via === 'key') armTimer = setTimeout(() => void begin(run), HOLD_MS);
  else void begin(run);
}

function startCapture(run: number): void {
  api.sttWarmup();
  capturing = true;
  openMic().catch((err: unknown) => {
    if (run !== runId) return;
    cancel();
    showToast(micError(err));
  });
}

async function begin(run: number): Promise<void> {
  if (run !== runId || dictation.phase !== 'arming') return;
  if (!installed) {
    installed = (await api.sttStatus()).installed;
    if (run !== runId) return;
    if (installed) startCapture(run);
  }
  if (!installed) {
    cancel();
    void offerSetup();
    return;
  }
  target = resolveTarget();
  if (!target) {
    cancel();
    showToast('Where should the text go? Click into a terminal or text field first.');
    return;
  }
  dictation.targetLabel = target.kind === 'field' ? 'text field' : target.session.title;
  dictation.phase = 'recording';
  emit();
}

/** Zeitmarken je Diktat, für Fehlersuche und Rauchtest: performance.getEntriesByType('mark') */
function mark(step: string): void {
  performance.mark('stt:' + step);
}

async function finish(): Promise<void> {
  if (dictation.phase !== 'recording') return;
  if (!dictation.live) {
    // nothing was recorded; the microphone stays open for a moment, so the next try starts at once
    cancel();
    showToast('The microphone was still starting. Speak as soon as “Recording” appears.');
    return;
  }
  const run = runId;
  const t = target;
  taken = false;
  dictation.phase = 'transcribing';
  dictation.level = 0;
  emit();
  performance.clearMarks();
  mark('loslassen');
  try {
    await sleep(TAIL_MS);
    mark('nachlauf');
    const m = mic ?? (micOpening ? await micOpening.catch(() => null) : null);
    if (m) await flushMic(m);
    if (run !== runId) return;
    const audio = resample(concat(chunks), m?.ctx.sampleRate ?? RATE, RATE);
    dropSamples();
    taken = true;
    capturing = again;
    if (!hasSpeech(audio)) {
      showToast('Heard nothing. Is the right microphone selected?');
      return;
    }
    const samples = normalize(audio);
    mark('gesendet');
    const text = await api.sttTranscribe(samples);
    mark('erkannt');
    void refreshStatus();
    if (run !== runId) return;
    if (text) insert(t, text);
    else showToast('Could not understand anything.');
    mark('eingefuegt');
  } catch (err) {
    showToast('Voice input: ' + errorText(err));
  } finally {
    if (run === runId) next();
  }
}

/** Ends the dictation. If the key is held again already, the next one begins with what was said since. */
function next(): void {
  const spoken = again ? { chunks, frames: capturedFrames, live: dictation.live } : null;
  reset();
  if (!spoken) return;
  arm('key');
  chunks = spoken.chunks;
  capturedFrames = spoken.frames;
  dictation.live = spoken.live;
}

function dropSamples(): void {
  chunks = [];
  capturedFrames = 0;
  dictation.live = false;
}

function pressAgain(): void {
  again = true;
  capturing = true;
}

/** Released before the last dictation was done, or it was a shortcut like Ctrl+C. */
function dropAgain(): void {
  if (!again) return;
  again = false;
  if (!taken) return;
  capturing = false;
  dropSamples();
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** 🎤-Knopf: erster Klick startet, zweiter fügt ein. */
export function toggleDictation(): void {
  if (dictation.phase === 'idle') arm('button');
  else if (dictation.phase === 'recording' && dictation.via === 'button') void finish();
  else if (dictation.phase === 'arming' || dictation.phase === 'recording') cancel();
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.code === HOLD_CODE) {
    // nur allein gedrückt (die Taste selbst setzt ctrlKey bzw. altKey)
    const otherModifier = e.shiftKey || e.metaKey || (IS_MAC ? e.ctrlKey : e.altKey);
    if (e.repeat || otherModifier) return;
    if (dictation.phase === 'transcribing') pressAgain();
    else arm('key');
    return;
  }
  dropAgain();
  if (dictation.phase !== 'arming' && dictation.phase !== 'recording') return;
  if (dictation.via === 'key') {
    // eine weitere Taste: Das war ein normales Kürzel wie Strg+C, keine Spracheingabe
    cancel();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    cancel();
  }
}

function onKeyUp(e: KeyboardEvent): void {
  if (e.code !== HOLD_CODE) return;
  dropAgain();
  if (dictation.via !== 'key') return;
  if (dictation.phase === 'arming') cancel();
  else if (dictation.phase === 'recording') void finish();
}

function onBlur(): void {
  // das Loslassen der Taste käme nicht mehr an
  dropAgain();
  if (dictation.via === 'key' && (dictation.phase === 'arming' || dictation.phase === 'recording')) cancel();
}

// ---------------------------------------------------------------- Einrichtung

let offering = false;

const DATA_DIR = api.platform === 'win32' ? '%LOCALAPPDATA%\\prsm\\stt' : api.platform === 'darwin' ? '~/Library/Application Support/prsm/stt' : '~/.local/share/prsm/stt';

/** Fragt, ob das Spracherkennungsmodell heruntergeladen werden soll. */
export async function offerSetup(): Promise<void> {
  if (offering || dictation.phase === 'setup') return;
  offering = true;
  try {
    const ok = await openDialog({
      title: 'Set up voice input?',
      text:
        `PRSM downloads NVIDIA’s Parakeet v3 speech recognition model once (about 670 MB, to ${DATA_DIR}). ` +
        'It understands 25 European languages, including English and German, and detects the language by itself.\n\n' +
        'Recognition runs entirely on this computer, on the graphics card if there is one. No recording leaves it.',
      fields: [],
      okLabel: 'Download',
      cancel: true,
    });
    if (ok) void runSetup();
  } finally {
    offering = false;
  }
}

/** Worauf die Erkennung zuletzt lief, z. B. „Grafikkarte (Vulkan)“; leer, solange sie nicht geladen war. */
let backend = '';

export function sttBackend(): string {
  return backend;
}

async function refreshStatus(): Promise<void> {
  const s = await api.sttStatus();
  installed = s.installed;
  backend = s.backend;
}

async function runSetup(): Promise<void> {
  if (dictation.phase !== 'idle') return;
  dictation.phase = 'setup';
  dictation.setup = { received: 0, total: 0 };
  emit();
  try {
    await api.sttSetup();
    installed = true;
    // gleich laden, damit das erste Diktat nicht warten muss
    api.sttWarmup();
    showToast(`Voice input is ready: hold the ${HOLD_KEY}, speak, release.`);
  } catch (err) {
    showToast('Setup failed: ' + errorText(err));
  } finally {
    dictation.setup = null;
    dictation.phase = 'idle';
    emit();
  }
}

export function initDictation(): void {
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('blur', onBlur);
  api.onSttProgress((p) => {
    if (dictation.phase !== 'setup') return;
    dictation.setup = p;
    emit();
  });
  void api.sttStatus().then((s) => {
    installed = s.installed;
    backend = s.backend;
    // Fenster neu geladen, während die Einrichtung lief: weiter anzeigen
    if (s.installing) void runSetup();
  });
}
