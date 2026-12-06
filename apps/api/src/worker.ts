import { config as dotenv } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { createRuntime } from './runtime.js';

dotenv({ path: fileURLToPath(new URL('../../../.env', import.meta.url)), quiet: true });
let runtime: Awaited<ReturnType<typeof createRuntime>> | undefined;
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await runtime?.close();
}
try {
  const config = loadConfig();
  if (config.STORAGE_MODE !== 'persistent') throw new Error('The standalone worker requires STORAGE_MODE=persistent');
  runtime = await createRuntime(config, { role: 'worker' });
  process.once('SIGINT', () => { void stop(); });
  process.once('SIGTERM', () => { void stop(); });
  await runtime.start();
  process.stdout.write('X-Pulse worker started.\n');
} catch (error) {
  await stop().catch(() => undefined);
  process.stderr.write(`${error instanceof Error ? error.message : 'Worker startup failed'}\n`);
  process.exitCode = 1;
}
