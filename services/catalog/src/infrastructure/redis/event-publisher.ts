import type { Redis } from '@eis/shared';
import type { DomainEvent, EventPublisher } from '../../application/ports/event-publisher.js';

export const EVENTS_STREAM = 'catalog:events';

/** Publica eventos en Redis Streams (contracts/redis-and-events.md). Entrega al-menos-una-vez. */
export class RedisStreamEventPublisher implements EventPublisher {
  constructor(private readonly redis: Redis) {}

  async publish(e: DomainEvent): Promise<void> {
    await this.redis.xadd(
      EVENTS_STREAM,
      'MAXLEN',
      '~',
      10_000,
      '*',
      'type',
      e.type,
      'occurredAt',
      e.occurredAt,
      'requestId',
      e.requestId,
      'payload',
      JSON.stringify(e.payload),
    );
  }
}
