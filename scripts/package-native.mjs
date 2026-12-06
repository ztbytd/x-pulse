import { spawnSync, execFileSync } from 'node:child_process';
import { createReadStream, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(process.argv[2] ?? 'release-artifacts');
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
if (execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim()) throw new Error('Commit the tested source before packaging a release');
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? '/x-pulse';
if (basePath && !/^\/[A-Za-z0-9_-]+$/.test(basePath)) throw new Error('Invalid application base path');
mkdirSync(output, { recursive: true });
const image = `x-pulse:native-${revision.slice(0, 12)}`;
function docker(args) {
  const result = spawnSync('docker', args, { cwd: root, stdio: 'inherit', windowsHide: true });
  if (result.status !== 0) throw new Error('Docker release operation failed');
}
docker(['build', '--build-arg', `RELEASE_REVISION=${revision}`, '--build-arg', `NEXT_PUBLIC_BASE_PATH=${basePath}`, '-t', image, '.']);
const archive = `x-pulse-${revision}.tar.gz`;
docker(['run', '--rm', '--user', '0:0', '--mount', `type=bind,source=${output.replaceAll('\\', '/')},target=/out`, image,
  'tar', '-czf', `/out/${archive}`, '--exclude=./apps/web/.next/cache', '--exclude=./node_modules/.cache', '-C', '/app', '.']);
const hash = createHash('sha256');
for await (const chunk of createReadStream(resolve(output, archive))) hash.update(chunk);
const sha256 = hash.digest('hex');
writeFileSync(resolve(output, `${archive}.sha256`), `${sha256}  ${archive}\n`);
console.log(JSON.stringify({ revision, basePath, image, archive: resolve(output, archive), sha256 }));
