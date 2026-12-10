import { loadConfig } from './infrastructure/config.js';
import { buildContainer } from './container.js';
import { createApp } from './http/app.js';

const config = loadConfig();
const container = buildContainer(config);
const { logger } = container;

// ADR-016: cada instancia corre un relé; el arriendo de filas evita el trabajo duplicado.
container.relay.start();
container.enrollmentConsumer?.start();
// Spec 015: validación y limpieza de videos (lease en la base; cualquier instancia puede tomarlos).
container.videoJobs?.start();

const server = createApp(container).listen(config.port, () => {
  logger.info({ port: config.port }, 'servicio iniciado');
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    logger.info({ signal }, 'cerrando servicio');
    server.close(() => {
      void container.close().finally(() => process.exit(0));
    });
  });
}
