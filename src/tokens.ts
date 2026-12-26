import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir, type Platform } from './db.ts';

const file = (platform: Platform) => join(dataDir(), 'tokens', `${platform}.json`);

export const hasToken = (platform: Platform) => existsSync(file(platform));

export function readToken(platform: Platform): any {
  if (!hasToken(platform)) throw new Error(`not signed in: run \`npm run retentive -- login ${platform}\``);
  return JSON.parse(readFileSync(file(platform), 'utf8'));
}

export function writeToken(platform: Platform, token: object) {
  mkdirSync(join(dataDir(), 'tokens'), { recursive: true, mode: 0o700 });
  writeFileSync(file(platform), JSON.stringify(token), { mode: 0o600 });
}
