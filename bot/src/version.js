// RunnerBot's version, from package.json; setup records it in each HUD it creates.

import { readFileSync } from 'node:fs';

export const VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  } catch {
    return 'unknown';
  }
})();
