/**
 * Eigener Prozess für die Spracherkennung (Electron utilityProcess): lädt Parakeet über whisper.node.
 * Stürzt dabei ein Grafiktreiber ab, trifft es nur diesen Prozess, nicht PRSM.
 *
 * Nachrichten vom Hauptprozess:
 *   { type: 'init', modelPath, variant, threads }  →  { type: 'ready', ms }
 *   { type: 'transcribe', id, samples }            →  { type: 'result', id, text, ms }
 * Fehler kommen als { type: 'error', id?, message } zurück.
 * Woran das Modell rechnet (Vulkan, Metal, CPU), steht in den nativen Meldungen auf stderr.
 */
import { initParakeet, type LibVariant } from '@fugood/whisper.node';

type Request =
  | { type: 'init'; modelPath: string; variant: LibVariant; threads: number }
  | { type: 'transcribe'; id: number; samples: Float32Array };

let ctx: Awaited<ReturnType<typeof initParakeet>> | null = null;
let threads = 4;
const port = process.parentPort;

port.on('message', (e) => void handle(e.data as Request));

async function handle(msg: Request): Promise<void> {
  try {
    if (msg.type === 'init') {
      threads = msg.threads;
      const start = Date.now();
      ctx = await initParakeet({ filePath: msg.modelPath, useGpu: true }, msg.variant);
      // Probelauf mit einer Sekunde Stille: Vulkan kompiliert dabei seine Shader,
      // sonst dauert das erste echte Diktat ein paar Sekunden länger
      await ctx.transcribeData(new Float32Array(16000), { maxThreads: threads }).promise;
      port.postMessage({ type: 'ready', ms: Date.now() - start });
    } else {
      if (!ctx) throw new Error('Die Spracherkennung ist noch nicht geladen.');
      const start = Date.now();
      const result = await ctx.transcribeData(msg.samples, { maxThreads: threads }).promise;
      port.postMessage({ type: 'result', id: msg.id, text: result.result, ms: Date.now() - start });
    }
  } catch (err) {
    port.postMessage({ type: 'error', id: msg.type === 'transcribe' ? msg.id : undefined, message: err instanceof Error ? err.message : String(err) });
  }
}
