export type DomainEventType =
  | 'course.published'
  | 'course.reviewed'
  | 'course.rejected'
  | 'course.change_approved'
  // Spec 015: el asistente transcribe el video nuevo o borra la transcripción del que se quitó.
  | 'lesson.video.ready'
  | 'lesson.video.removed'
  // Spec 017 (R-08): video listo en el borrador de un curso vivo; el asistente genera los subtítulos, no el RAG.
  | 'lesson.video.staged'
  // Spec 017 (US3)
  | 'course.transferred'
  | 'course.retired';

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
