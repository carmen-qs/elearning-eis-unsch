/**
 * Inscripciones: las alimenta el módulo de compra (todavía no existe). Hoy hay un adaptador de
 * desarrollo sobre Redis y uno en memoria para pruebas; después una proyección del evento
 * `enrollment.created` (contracts/redis-and-events.md).
 */
export interface EnrollmentChecker {
  isEnrolled(userId: string, courseId: string): Promise<boolean>;
  /** ¿Hay al menos una persona inscrita? Impide borrar clases de un curso publicado. */
  hasEnrollments(courseId: string): Promise<boolean>;
}
