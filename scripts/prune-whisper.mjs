// whisper.node installiert für jedes System alle Varianten als optionale Pakete. PRSM nutzt nur die
// Standard- und die Vulkan-Variante (src/main/stt.ts). Gelöscht werden nach der Installation:
//   - CUDA: nur für die neuesten NVIDIA-Generationen gebaut, unter Linux bis zu 280 MB
//   - Snapdragon (Qualcomm-NPU unter Linux)
//   - WASM: die Browser-Fassung, im Electron-Hauptprozess unnötig
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'node_modules', '@fugood');
if (existsSync(dir)) {
  for (const name of readdirSync(dir)) {
    if (/^node-whisper-.+-(cuda|snapdragon)$/.test(name) || name === 'node-whisper-wasm') {
      rmSync(join(dir, name), { recursive: true, force: true });
      console.log(`Ungenutzte whisper.node-Variante entfernt: @fugood/${name}`);
    }
  }
}
