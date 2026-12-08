import { contextBridge, ipcRenderer } from 'electron';

/**
 * Preload of PRSM's own windows for HTML pages (screenshots for agents, src/main/views.ts capture()).
 * The bridge script of the page (window.prsm) asks this one instead of the PRSM window it isn't in.
 */
contextBridge.exposeInMainWorld('prsmHost', {
  request: (type: string, data: Record<string, unknown>): Promise<unknown> => ipcRenderer.invoke('view:bridge', type, data),
});
