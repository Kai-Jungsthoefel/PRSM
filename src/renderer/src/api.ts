import type { PrsmApi } from '../../shared/types';

declare global {
  interface Window {
    prsm: PrsmApi;
  }
}

export const api: PrsmApi = window.prsm;
