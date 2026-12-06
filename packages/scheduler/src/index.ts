import { SchedulerService, type SchedulerOptions } from './service.js';
import { BullScheduler, MemoryScheduler, type SchedulerRunner } from './runners.js';
export * from './service.js';
export * from './runners.js';
export * from './automation.js';

export function createScheduling(options: SchedulerOptions & {
  storageMode: 'memory' | 'persistent'; redisUrl?: string; worker?: boolean;
  queueName?: string; prefix?: string; intervalMs?: number;
}) {
  const service = new SchedulerService(options);
  let runner: SchedulerRunner;
  if (options.storageMode === 'persistent') {
    if (!options.redisUrl) throw new Error('Persistent scheduling requires Redis');
    runner = new BullScheduler(service, { redisUrl: options.redisUrl, worker: options.worker, queueName: options.queueName, prefix: options.prefix, intervalMs: options.intervalMs });
  } else { runner = new MemoryScheduler(service, { intervalMs: options.intervalMs }); }
  return { service, runner, start: () => runner.start(), close: () => runner.close() };
}
