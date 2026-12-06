import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';

const root = fileURLToPath(new URL('../', import.meta.url));
const envFile = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envFile)) loadEnvFile(envFile);
const production = process.argv.includes('--production');
const webPort = process.env.WEB_PORT ?? '3000';
const apiPort = process.env.PORT ?? '4000';
if (![webPort, apiPort].every(port => /^\d+$/.test(port) && Number(port) > 0 && Number(port) <= 65535) || Number(webPort) === Number(apiPort)) {
  throw new Error('WEB_PORT and PORT must be distinct valid ports');
}
const apiEntry = production ? 'apps/api/dist/server.js' : 'apps/api/src/server.ts';
if (production && !existsSync(fileURLToPath(new URL(`../${apiEntry}`, import.meta.url)))) throw new Error('Run pnpm build before pnpm start');
const apiHost = process.env.HOST ?? '127.0.0.1';
const upstreamHost = apiHost === '0.0.0.0' ? '127.0.0.1' : apiHost === '::' ? '[::1]' : apiHost.includes(':') ? `[${apiHost}]` : apiHost;
const localDemo = (process.env.MOCK_MODE ?? 'true') === 'true' && ['127.0.0.1', 'localhost', '::1'].includes(apiHost);
const commonEnv = {
  ...process.env, PORT: apiPort,
  API_BASE_URL: process.env.API_BASE_URL ?? `http://${upstreamHost}:${apiPort}`,
  ...(localDemo && !process.env.ALLOWED_WEB_ORIGINS ? { ALLOWED_WEB_ORIGINS: `http://localhost:${webPort},http://127.0.0.1:${webPort}` } : {}),
};
const children = [
  spawn(process.execPath, production ? [apiEntry] : ['--conditions=development', '--import', 'tsx', '--watch', apiEntry], { cwd: root, windowsHide: true, env: commonEnv, stdio: 'inherit' }),
  spawn(process.execPath, ['node_modules/next/dist/bin/next', production ? 'start' : 'dev', '--hostname', '127.0.0.1', '--port', webPort], { cwd: fileURLToPath(new URL('../apps/web/', import.meta.url)), windowsHide: true, env: commonEnv, stdio: 'inherit' }),
];
if ((process.env.STORAGE_MODE ?? 'memory') === 'persistent') {
  children.push(spawn(process.execPath, production ? ['apps/api/dist/worker.js'] : ['--conditions=development', '--import', 'tsx', '--watch', 'apps/api/src/worker.ts'], { cwd: root, windowsHide: true, env: commonEnv, stdio: 'inherit' }));
}
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (!child.pid || child.exitCode !== null) continue;
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else child.kill('SIGTERM');
  }
  process.exitCode = code;
}
for (const child of children) {
  child.once('error', () => { process.stderr.write('A workspace service could not start.\n'); stop(1); });
  child.once('exit', code => { if (!stopping) stop(code ?? 1); });
}
process.once('SIGINT', () => stop());
process.once('SIGTERM', () => stop());
