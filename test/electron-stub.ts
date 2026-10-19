import { tmpdir } from 'node:os';
export const app = { getPath: () => tmpdir(), isPackaged: false };
