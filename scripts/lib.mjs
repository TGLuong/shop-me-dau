import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';

export const DB_NAME = 'shop-me-dau-db';
export const BUCKET = 'shop-me-dau-images';

/** Cùng định dạng với hashPin() trong src/index.ts */
export function hashPin(pin) {
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(pin, salt, 100000, 32, 'sha256');
  return `pbkdf2$100000$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export const sql = (v) =>
  v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`;

export function target(argv) {
  if (argv.includes('--remote')) return '--remote';
  if (argv.includes('--local')) return '--local';
  console.error('Thiếu --local hoặc --remote');
  process.exit(1);
}

export function wrangler(args) {
  execFileSync('npx', ['wrangler', ...args], { stdio: 'inherit' });
}
