import { loadConfig } from './infrastructure/config.js';
import { buildContainer } from './container.js';
import { seedDirector } from './application/use-cases/seed-director.js';
import { createApp } from './http/app.js';
import { expireInvitations } from './application/use-cases/teacher-onboarding/index.js';
import { scheduleDaily } from './infrastructure/jobs/daily-job.js';

const config = loadConfig();
const container = await buildContainer(config);
const { logger } = container;

await seedDirector(container.deps, config.seedDirector);

// Spec 017 (T040): las invitaciones pendientes vencidas se marcan `expired` una vez al día.
const stopJobs = scheduleDaily(
  container.redis,
  'expire-invitations',
  () => expireInvitations(container.deps, { ip: '127.0.0.1', requestId: 'job:expire-invitations' }),
  logger,
);

const server = createApp(container).listen(config.port, () => {
  logger.info({ port: config.port }, 'servicio iniciado');
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    logger.info({ signal }, 'cerrando servicio');
    stopJobs();
    server.close(() => {
      void container.close().finally(() => process.exit(0));
    });
  });
}
