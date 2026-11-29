import { loadConfig } from './infrastructure/config.js';
import { buildContainer } from './container.js';
import { createApp } from './http/app.js';

const config = loadConfig();
const container = buildContainer(config);
const { logger } = container;

container.startBackground();

const server = createApp(container).listen(config.port, () => {
  logger.info(
    { port: config.port, llm: config.llm.provider, embeddings: config.embeddings.provider },
    'servicio iniciado',
  );
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    logger.info({ signal }, 'cerrando servicio');
    server.close(() => {
      void container.close().finally(() => process.exit(0));
    });
  });
}
