import { createLogger, type Logger } from '@eis/shared';
import type { AuditLog } from './application/ports/audit-log.js';
import type { Clock } from './application/ports/clock.js';
import { SystemClock } from './infrastructure/clock/system-clock.js';
import type { Config } from './infrastructure/config.js';
import { createPrismaClients, disconnectClients } from './infrastructure/prisma/client.js';
import { PrismaAuditLog } from './infrastructure/prisma/security-event-repository.js';

/** Raíz de composición: único lugar donde se conectan puertos con adaptadores reales. */
export interface Container {
  config: Config;
  logger: Logger;
  clock: Clock;
  auditLog: AuditLog;
  close(): Promise<void>;
}

export function buildContainer(config: Config): Container {
  const logger = createLogger('auth', config.logLevel);
  const db = createPrismaClients({
    primaryUrl: config.databaseUrl,
    replicaUrl: config.databaseReplicaUrl,
  });
  return {
    config,
    logger,
    clock: new SystemClock(),
    auditLog: new PrismaAuditLog(db),
    close: () => disconnectClients(db),
  };
}
