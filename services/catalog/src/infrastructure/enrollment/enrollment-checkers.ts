import type { Redis } from '@eis/shared';
import type { EnrollmentChecker } from '../../application/ports/enrollment-checker.js';

export const enrolledKey = (courseId: string) => `catalog:dev:enrolled:${courseId}`;

/**
 * Desarrollo: las inscripciones viven en conjuntos de Redis que rellena `scripts/dev-enroll.mjs`.
 * Cuando exista el módulo de compra, una proyección del evento `enrollment.created` lo sustituirá
 * (contracts/redis-and-events.md) sin tocar el dominio.
 */
export class RedisEnrollmentChecker implements EnrollmentChecker {
  constructor(private readonly redis: Redis) {}
  async isEnrolled(userId: string, courseId: string) {
    return (await this.redis.sismember(enrolledKey(courseId), userId)) === 1;
  }
  async hasEnrollments(courseId: string) {
    return (await this.redis.scard(enrolledKey(courseId))) > 0;
  }
}

/** Solo para pruebas y demostraciones (`ENROLLMENT_CHECKER=fake`): guarda en memoria, no escala. */
export class InMemoryEnrollmentChecker implements EnrollmentChecker {
  private readonly enrolled = new Map<string, Set<string>>();
  enroll(courseId: string, userId: string) {
    if (!this.enrolled.has(courseId)) this.enrolled.set(courseId, new Set());
    this.enrolled.get(courseId)!.add(userId);
  }
  async isEnrolled(userId: string, courseId: string) {
    return this.enrolled.get(courseId)?.has(userId) ?? false;
  }
  async hasEnrollments(courseId: string) {
    return (this.enrolled.get(courseId)?.size ?? 0) > 0;
  }
}
