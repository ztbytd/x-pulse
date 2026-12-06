import { config as dotenv } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createRuntime } from './runtime.js';

dotenv({ path: fileURLToPath(new URL('../../../.env', import.meta.url)), quiet: true });

let runtime: Awaited<ReturnType<typeof createRuntime>> | undefined;
let app: ReturnType<typeof buildApp> | undefined;
try {
  const config = loadConfig();
  runtime = await createRuntime(config);
  app = buildApp({ ...runtime, logger: true });
  app.addHook('onClose', runtime.close);
  await runtime.start();
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await app?.close();
  };
  process.once('SIGTERM', () => { void shutdown(); });
  process.once('SIGINT', () => { void shutdown(); });
  await app.listen({ host: config.HOST, port: config.PORT });
} catch (error) {
  if (app) await app.close().catch(() => undefined);
  else if (runtime) await runtime.close().catch(() => undefined);
  // Avoid dumping config objects or upstream errors containing credentials.
  process.stderr.write(`${error instanceof Error ? error.message : '启动失败'}\n`);
  process.exitCode = 1;
}
