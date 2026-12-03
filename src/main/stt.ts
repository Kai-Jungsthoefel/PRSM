import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, statSync } from 'node:fs';
import { mkdir, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { availableParallelism, homedir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type { LibVariant } from '@fugood/whisper.node';
import { net, utilityProcess, type UtilityProcess, type WebContents } from 'electron';
import type { SttProgress, SttStatus } from '../shared/types';

/**
 * Lokale Spracherkennung mit NVIDIA Parakeet TDT 0.6B v3 (25 europäische Sprachen, erkennt die
 * Sprache selbst, setzt Satzzeichen). Nichts verlässt den Rechner.
 *
 * Das Modell läuft über whisper.node (whisper.cpp) in einem eigenen Prozess (stt-worker.ts):
 *   - Windows und Linux: Vulkan, also auf Grafikkarten von NVIDIA, AMD und Intel. Ohne Grafikkarte
 *     oder Vulkan-Treiber rechnet derselbe Build auf dem Prozessor.
 *   - macOS: Metal auf Apple-Chips, sonst der Prozessor.
 * Stürzt der Prozess mit Vulkan ab, nimmt PRSM ab dann den reinen CPU-Build und merkt sich das.
 *
 * Das Modell wird einmalig in einen rechnerlokalen Ordner geladen (unter Windows nicht ins
 * Roaming-Profil) und gegen eine feste Prüfsumme geprüft.
 */

const MODEL = {
  file: 'ggml-parakeet-tdt-0.6b-v3-q8_0.bin',
  url: 'https://huggingface.co/ggml-org/parakeet-GGUF/resolve/main/ggml-parakeet-tdt-0.6b-v3-q8_0.bin',
  sha256: '4d64e9e96c2792186d072fde0034df0ad670cf680a2f53069052ead827fd600e',
  size: 668_757_119,
};

/** Reste aus der Zeit, als PRSM Whisper benutzte: Einträge im alten Ordner …\prsm\whisper */
const OBSOLETE = ['bin', 'ggml-large-v3-turbo-q5_0.bin', 'ggml-large-v3-turbo-q5_0.bin.part', 'whisper-bin-x64.zip'];

const RATE = 16000;
const MAX_SECONDS = 300;
const IDLE_STOP_MS = 30 * 60 * 1000;
const START_TIMEOUT_MS = 120 * 1000;

function defaultDataDir(): string {
  if (process.platform === 'win32') return join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'prsm', 'stt');
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'prsm', 'stt');
  return join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'prsm', 'stt');
}

const baseDir = process.env.PRSM_STT_DIR ?? defaultDataDir();
const modelPath = join(baseDir, MODEL.file);
/** merkt sich, dass Vulkan auf diesem Rechner abgestürzt ist */
const vulkanBrokenFile = join(baseDir, 'vulkan-abgestuerzt');

function modelInstalled(): boolean {
  try {
    return statSync(modelPath).size === MODEL.size;
  } catch {
    return false;
  }
}

/** Die Rechen-Threads warten aktiv aufeinander: nicht mehr als echte Kerne, höchstens 8. */
const threads = Math.max(2, Math.min(8, Math.floor(availableParallelism() / 2)));

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Der Virenscanner hält frisch geschriebene Dateien kurz fest: ein paar Mal versuchen. */
async function renameRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(from, to);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 40 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw err;
      await sleep(250);
    }
  }
}

const rmRetry = (path: string): Promise<void> => rm(path, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });

/** Lädt eine Datei, prüft ihre SHA-256-Prüfsumme und legt sie erst dann unter dest ab. */
async function download(url: string, dest: string, expected: { sha256: string }, onBytes: (n: number) => void): Promise<void> {
  const part = dest + '.part';
  // net.fetch nutzt den Netzwerkstapel von Chromium, also auch den Proxy aus den Systemeinstellungen
  const res = await net.fetch(url);
  if (!res.ok || !res.body) throw new Error(`Download fehlgeschlagen (HTTP ${res.status})`);
  const hash = createHash('sha256');
  const count = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      hash.update(chunk);
      onBytes(chunk.length);
      cb(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(res.body as unknown as NodeReadableStream<Uint8Array>), count, createWriteStream(part));
    if (hash.digest('hex') !== expected.sha256) throw new Error('Prüfsumme stimmt nicht, der Download ist beschädigt oder verändert');
    await renameRetry(part, dest);
  } finally {
    await rmRetry(part);
  }
}

/** Zeilenumbrüche und Steuerzeichen raus: Ein Umbruch würde im Terminal den Befehl abschicken. */
function cleanTranscript(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Liest aus den nativen Meldungen, worauf das Modell rechnet. */
function backendFromLog(line: string): string | null {
  const gpu = /using (Vulkan|Metal)\d* backend/i.exec(line);
  if (gpu) return `Grafikkarte (${gpu[1]})`;
  if (/no GPU found/i.test(line)) return 'Prozessor';
  return null;
}

class WorkerCrashed extends Error {}

interface Worker {
  proc: UtilityProcess;
  variant: LibVariant;
  ready: Promise<void>;
  log: string;
  /** von PRSM selbst beendet (Leerlauf, Programmende): kein Absturz */
  stopping: boolean;
}

export class SpeechToText {
  private worker: Worker | null = null;
  private starting: Promise<Worker> | null = null;
  private installing: Promise<void> | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private backend = '';
  /** Vulkan ist in dieser Sitzung abgestürzt (die Datei dazu wird asynchron geschrieben) */
  private vulkanBroken = existsSync(vulkanBrokenFile);
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (text: string) => void; reject: (err: Error) => void }>();

  constructor(private readonly getTarget: () => WebContents | null) {}

  private chooseVariant(): LibVariant {
    const forced = process.env.PRSM_STT_VARIANT;
    if (forced === 'default' || forced === 'vulkan') return forced;
    // Metal steckt auf dem Mac im Standard-Build
    if (process.platform === 'darwin') return 'default';
    return this.vulkanBroken ? 'default' : 'vulkan';
  }

  status(): SttStatus {
    return { installed: modelInstalled(), installing: !!this.installing, backend: this.backend };
  }

  setup(): Promise<void> {
    this.installing ??= this.install().finally(() => {
      this.installing = null;
    });
    return this.installing;
  }

  /** Lädt das Modell im Hintergrund, z. B. beim Drücken der Taste oder kurz nach dem Start. */
  warmup(): void {
    if (!modelInstalled()) return;
    this.ensureWorker().catch(() => {
      // der Fehler kommt beim Erkennen noch einmal und wird dort angezeigt
    });
  }

  async transcribe(samples: Float32Array): Promise<string> {
    if (!modelInstalled()) throw new Error('Die Spracheingabe ist noch nicht eingerichtet.');
    if (!(samples instanceof Float32Array) || samples.length < RATE / 10 || samples.length > RATE * MAX_SECONDS) throw new Error('Ungültige Aufnahme.');
    try {
      return cleanTranscript(await this.request(samples));
    } catch (err) {
      // Mit Vulkan abgestürzt: Der nächste Prozess rechnet auf dem Prozessor, die Aufnahme geht nicht verloren
      if (err instanceof WorkerCrashed && this.chooseVariant() === 'default') return cleanTranscript(await this.request(samples));
      throw err;
    }
  }

  stop(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    const worker = this.worker;
    this.worker = null;
    if (!worker) return;
    worker.stopping = true;
    worker.proc.kill();
  }

  // ---------------------------------------------------------------- Einrichtung

  private async install(): Promise<void> {
    await mkdir(baseDir, { recursive: true });
    await this.removeObsolete();
    if (modelInstalled()) return;
    let received = 0;
    let lastSent = 0;
    const report = (force = false): void => {
      const now = Date.now();
      if (!force && now - lastSent < 100) return;
      lastSent = now;
      this.getTarget()?.send('stt:progress', { received, total: MODEL.size } satisfies SttProgress);
    };
    report(true);
    await download(MODEL.url, modelPath, MODEL, (n) => {
      received += n;
      report();
    });
  }

  /** Räumt den alten Whisper-Ordner auf, aber nur am Standardort und nur die bekannten Einträge. */
  private async removeObsolete(): Promise<void> {
    if (process.env.PRSM_STT_DIR) return;
    const oldDir = join(defaultDataDir(), '..', 'whisper');
    for (const name of OBSOLETE) await rmRetry(join(oldDir, name)).catch(() => {});
    // nur, wenn er jetzt leer ist
    await rmdir(oldDir).catch(() => {});
  }

  // ---------------------------------------------------------------- Prozess

  private touch(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.stop(), IDLE_STOP_MS);
  }

  private async request(samples: Float32Array): Promise<string> {
    const worker = await this.ensureWorker();
    const id = this.nextId++;
    try {
      return await new Promise<string>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        worker.proc.postMessage({ type: 'transcribe', id, samples });
      });
    } finally {
      this.pending.delete(id);
      this.touch();
    }
  }

  private async ensureWorker(): Promise<Worker> {
    this.touch();
    if (this.worker) {
      await this.worker.ready;
      return this.worker;
    }
    // Aufwärmen und Erkennen können gleichzeitig hier ankommen: nur ein Prozess
    this.starting ??= this.startWorker().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async startWorker(): Promise<Worker> {
    const variant = this.chooseVariant();
    const proc = utilityProcess.fork(join(__dirname, 'stt-worker.js'), [], {
      serviceName: 'PRSM Spracherkennung',
      stdio: 'pipe',
      // macOS: die nativen Bibliotheken von whisper.node sind nicht mit PRSM signiert
      allowLoadingUnsignedLibraries: true,
    });
    let onReady!: () => void;
    let onFail!: (err: Error) => void;
    const ready = new Promise<void>((resolve, reject) => {
      onReady = resolve;
      onFail = reject;
    });
    const worker: Worker = { proc, variant, ready, log: '', stopping: false };
    this.worker = worker;

    const read = (chunk: Buffer): void => {
      const text = chunk.toString('utf8');
      worker.log = (worker.log + text).slice(-8000);
      for (const line of text.split(/\r?\n/)) {
        const backend = backendFromLog(line);
        if (backend) this.backend = backend;
      }
    };
    proc.stdout?.on('data', read);
    proc.stderr?.on('data', read);

    proc.on('message', (msg: { type: string; id?: number; text?: string; message?: string }) => {
      if (msg.type === 'ready') onReady();
      else if (msg.type === 'result' && msg.id !== undefined) this.pending.get(msg.id)?.resolve(msg.text ?? '');
      else if (msg.type === 'error') {
        const err = new Error(msg.message || 'Unbekannter Fehler der Spracherkennung');
        if (msg.id !== undefined) this.pending.get(msg.id)?.reject(err);
        else onFail(err);
      }
    });

    proc.once('exit', (code) => {
      if (this.worker === worker) this.worker = null;
      const crashed = code !== 0 && !worker.stopping;
      if (crashed && variant === 'vulkan' && !process.env.PRSM_STT_VARIANT) {
        // ab jetzt den reinen CPU-Build nehmen, auch nach einem Neustart
        this.vulkanBroken = true;
        this.backend = '';
        void mkdir(baseDir, { recursive: true })
          .then(() => writeFile(vulkanBrokenFile, `Code ${code}, ${new Date().toISOString()}\n${worker.log.slice(-2000)}`))
          .catch(() => {});
      }
      const last = worker.log.trim().split(/\r?\n/).slice(-2).join(' · ');
      const err = crashed
        ? new WorkerCrashed(`Die Spracherkennung ist abgestürzt (Code ${code})${variant === 'vulkan' ? ', wohl im Grafiktreiber. PRSM rechnet ab jetzt auf dem Prozessor.' : last ? ': ' + last : '.'}`)
        : new Error('Die Spracherkennung wurde beendet.');
      onFail(err);
      for (const p of this.pending.values()) p.reject(err);
    });

    proc.once('spawn', () => proc.postMessage({ type: 'init', modelPath, variant, threads }));
    const timeout = setTimeout(() => onFail(new Error('Die Spracherkennung ist nicht rechtzeitig gestartet.')), START_TIMEOUT_MS);
    try {
      await ready;
    } catch (err) {
      if (this.worker === worker) this.stop();
      throw err;
    } finally {
      clearTimeout(timeout);
    }
    return worker;
  }
}
