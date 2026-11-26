import { createLogger } from '@eis/shared';
import { createApp, SERVICE_NAME } from './http/app.js';

const port = Number(process.env['PORT'] ?? 3005);
const logger = createLogger(SERVICE_NAME);

const server = createApp().listen(port, () => {
  logger.info({ port }, 'servicio iniciado');
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    logger.info({ signal }, 'cerrando servicio');
    server.close(() => process.exit(0));
  });
}
