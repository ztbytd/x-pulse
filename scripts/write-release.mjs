import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
if (existsSync(`${root}/.env`)) loadEnvFile(`${root}/.env`);
let revision = process.env.RELEASE_REVISION;
let dirty = false;
if (!revision) {
  try {
    revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
    dirty = Boolean(execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim());
  } catch { revision = 'development'; }
}
if (revision !== 'development' && !/^[a-f0-9]{40}$/.test(revision)) throw new Error('RELEASE_REVISION must be a complete Git commit');
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
if (basePath && !/^\/[A-Za-z0-9_-]+$/.test(basePath)) throw new Error('NEXT_PUBLIC_BASE_PATH must be empty or one safe path segment');
const publicDirectory = fileURLToPath(new URL('../apps/web/public/', import.meta.url));
mkdirSync(publicDirectory, { recursive: true });
writeFileSync(`${publicDirectory}/release.json`, JSON.stringify({ revision, sourceDirty: dirty, basePath, builtAt: new Date().toISOString() }) + '\n');
