/**
 * Inscripciones: las alimenta el módulo de compra mediante el stream `purchase:events`
 * (`ProjectedEnrollmentChecker`). Para desarrollo hay un adaptador sobre Redis y uno en memoria
 * (contracts/redis-and-events.md).
 */
export interface EnrollmentChecker {
  isEnrolled(userId: string, courseId: string): Promise<boolean>;
  /** ¿Hay al menos una persona inscrita? Impide borrar clases de un curso publicado. */
  hasEnrollments(courseId: string): Promise<boolean>;
}
