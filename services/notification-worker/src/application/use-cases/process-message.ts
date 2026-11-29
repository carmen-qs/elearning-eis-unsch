import { MalformedMessageError } from '../../domain/notification.js';
import { planMessage } from '../../domain/planner.js';
import type {
  AppLogger,
  AttemptCounter,
  Clock,
  DeadLetter,
  ExpirationStore,
} from '../ports/index.js';
import type { SendNotificationUseCase } from './send-notification.js';

export interface ProcessDeps {
  send: SendNotificationUseCase;
  expirations: ExpirationStore;
  attempts: AttemptCounter;
  dead: DeadLetter;
  clock: Clock;
  logger: AppLogger;
  maxAttempts: number;
}

/** `ack` = confirmar el mensaje (procesado, descartado o enviado a la cola de fallidos); `retry` = dejarlo pendiente. */
export type MessageOutcome = 'ack' | 'retry';

/** Un mensaje de un stream: planifica, envía y decide si se confirma (DA-005). */
export class ProcessMessageUseCase {
  constructor(private readonly d: ProcessDeps) {}

  async execute(
    stream: string,
    id: string,
    fields: Record<string, string>,
  ): Promise<MessageOutcome> {
    const { logger } = this.d;
    try {
      const plan = planMessage(stream, fields);
      if (plan.type === 'register_expiration') {
        await this.d.expirations.register(plan);
      } else if (plan.type === 'notify') {
        await this.d.send.execute(plan.notification);
      }
      await this.d.attempts.clear(stream, id).catch(() => undefined);
      return 'ack';
    } catch (err) {
      if (err instanceof MalformedMessageError) {
        logger.error({ stream, id, reason: err.message }, 'mensaje descartado');
        return 'ack';
      }
      const attempts = await this.d.attempts.fail(stream, id).catch(() => 1);
      if (attempts >= this.d.maxAttempts) {
        // La cola de fallidos no lleva enlaces, tokens ni correos (DA-005, DA-009).
        await this.d.dead.push({
          stream,
          id,
          type: fields['type'] ?? 'desconocido',
          reason: err instanceof Error ? err.name : 'Error',
          attempts,
          failedAt: this.d.clock.now(),
        });
        logger.error({ stream, id, attempts }, 'mensaje enviado a la cola de fallidos');
        return 'ack';
      }
      logger.warn(
        { stream, id, attempts, err: err instanceof Error ? err.name : 'Error' },
        'envío fallido: se reintentará',
      );
      return 'retry';
    }
  }
}
