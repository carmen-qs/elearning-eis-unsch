export type DomainEventType =
  | 'course.published'
  | 'course.reviewed'
  | 'course.rejected'
  | 'course.change_approved'
  // Spec 015: el asistente transcribe el video nuevo o borra la transcripción del que se quitó.
  | 'lesson.video.ready'
  | 'lesson.video.removed';

export interface DomainEvent {
  type: DomainEventType;
  occurredAt: string;
  requestId: string;
  payload: Record<string, unknown>;
}

/** Publica eventos para otros servicios (Redis Streams, contracts/redis-and-events.md). */
export interface EventPublisher {
  publish(event: DomainEvent): Promise<void>;
}
