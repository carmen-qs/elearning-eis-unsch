import { DomainError } from '../../domain/errors.js';
import type {
  AccessStore,
  Clock,
  HeartbeatStore,
  OutlineSource,
  ProgressReader,
  VideoSigner,
} from '../ports/index.js';
import { findLesson, loadOutline, requireAccess } from '../shared.js';

/** Spec 015 (FR-012): 15 min; el reproductor renueva antes de que venza. */
export const PLAYBACK_TTL_SECONDS = 900;

export interface PlaybackDeps {
  access: AccessStore;
  outlines: OutlineSource;
  signer: VideoSigner;
  reader: ProgressReader;
  heartbeats: HeartbeatStore;
  clock: Clock;
  ttlSeconds?: number;
}

export type PlaybackRole = 'student' | 'teacher' | 'director';

/**
 * URL firmada de corta vigencia con la posición de retoma. Acceso: inscripción vigente, o la docente dueña de un curso
 * publicado, o la Dirección (cursos publicados o en revisión, FR-030), sin inscripción.
 */
export class PlaybackUseCase {
  constructor(private readonly d: PlaybackDeps) {}

  async execute(input: {
    userId: string;
    role?: PlaybackRole;
    courseId: string;
    lessonId: string;
  }) {
    const role = input.role ?? 'student';
    let outline;
    if (role === 'student') {
      await requireAccess(this.d.access, this.d.clock, input.userId, input.courseId);
      outline = await loadOutline(this.d.outlines, input.courseId);
    } else if (role === 'director') {
      // FR-030: la Dirección revisa cursos en revisión además de los publicados; borradores y rechazados no.
      outline = await loadOutline(this.d.outlines, input.courseId, { review: true });
      const status = outline.status ?? 'published';
      if (status !== 'in_review' && status !== 'published') {
        throw new DomainError('NOT_FOUND', 'El curso no está disponible');
      }
    } else {
      outline = await loadOutline(this.d.outlines, input.courseId).catch((err: unknown) => {
        // A quien no es dueña ni Dirección no se le revela si el curso existe.
        if (role === 'teacher' && err instanceof DomainError && err.code === 'NOT_FOUND')
          return null;
        throw err;
      });
      if (outline?.teacherId !== input.userId) {
        await requireAccess(this.d.access, this.d.clock, input.userId, input.courseId);
        outline ??= await loadOutline(this.d.outlines, input.courseId);
      }
      if (!outline) throw new DomainError('NOT_FOUND', 'El curso no está disponible');
    }
    let lesson = findLesson(outline, input.lessonId);
    if (!lesson.videoUid) {
      // La copia del temario puede ser de antes de que el video quedara listo: se relee (con tope) antes de avisar.
      const fresh = await loadOutline(this.d.outlines, input.courseId, {
        fresh: true,
        ...(role === 'director' ? { review: true } : {}),
      }).catch(() => null);
      if (fresh) lesson = findLesson(fresh, input.lessonId);
    }
    if (!lesson.videoUid) {
      if (lesson.videoPending) {
        throw new DomainError('VIDEO_PROCESSING', 'El video se está procesando');
      }
      throw new DomainError('VIDEO_NOT_AVAILABLE', 'Esta clase aún no tiene video');
    }
    const now = this.d.clock.now();
    const signed = await this.d.signer.sign(
      lesson.videoUid,
      this.d.ttlSeconds ?? PLAYBACK_TTL_SECONDS,
      now,
    );

    const saved = (await this.d.reader.lessonProgress(input.userId, input.courseId)).find(
      (p) => p.lessonId === lesson.id,
    );
    const live = (await this.d.heartbeats.overlay(input.userId, [lesson.id])).get(lesson.id);
    const position = live?.positionSeconds ?? saved?.positionSeconds ?? 0;
    const completed = live?.completed ?? saved?.completed ?? false;
    return {
      lessonId: lesson.id,
      kind: signed.kind,
      url: signed.url,
      embedUrl: signed.embedUrl,
      captionsUrl: signed.captionsUrl,
      expiresAt: signed.expiresAt.toISOString(),
      // Una clase ya completada vuelve a empezar (DA-P5).
      resumePositionSeconds: completed ? 0 : position,
      completed,
    };
  }
}
