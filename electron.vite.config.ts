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
          // the `prsm` command and MCP server for agents (plain Node, see resources/bin)
          cli: resolve(__dirname, 'src/main/cli.ts'),
        },
      },
    },
  },
  preload: {},
  renderer: {
    plugins: [preact()],
  },
});
