import preact from '@preact/preset-vite';
import { defineConfig } from 'electron-vite';

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [preact()],
  },
});
