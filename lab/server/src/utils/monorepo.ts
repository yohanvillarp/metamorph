import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function findMonorepoRoot(startDir: string): string {
  let dir = startDir;
  while (dir !== dirname(dir)) {
    if (existsSync(join(dir, 'turbo.json'))) return dir;
    dir = dirname(dir);
  }
  return process.cwd();
}
