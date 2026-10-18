import type { ClipKitAPI } from '../shared/types';

declare global {
  interface Window {
    clipkit: ClipKitAPI;
  }
}


export {};
