import { loadConfig } from './infrastructure/config.js';
import { buildContainer } from './container.js';
import { createApp } from './http/app.js';

const config = loadConfig();
const container = await buildContainer(config);
const { logger } = container;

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
