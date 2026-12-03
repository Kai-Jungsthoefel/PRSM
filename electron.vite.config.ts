import { resolve } from 'node:path';
import preact from '@preact/preset-vite';
import { defineConfig } from 'electron-vite';

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          // eigener Prozess für die Spracherkennung (utilityProcess)
          'stt-worker': resolve(__dirname, 'src/main/stt-worker.ts'),
        },
      },
    },
  },
  preload: {},
  renderer: {
    plugins: [preact()],
  },
});
