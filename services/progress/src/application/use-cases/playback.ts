import { DomainError } from '../../domain/errors.js';
import type {
  AccessStore,
  Clock,
  HeartbeatStore,
  OutlineSource,
  ProgressReader,
  VideoSigner,
} from '../ports/index.js';
import { findLesson, loadEnrolledOutline, loadOutline, requireAccess } from '../shared.js';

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
 * URL firmada de corta vigencia con la posición de retoma. Acceso: inscripción vigente, o la docente dueña del curso,
 * o la Dirección (cursos publicados, «Próximamente» o en revisión, FR-030), sin inscripción. Spec 017: la dueña y la
 * Dirección ven la versión en borrador (con el temario fresco); el alumno, siempre lo publicado.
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
    let draft = false;
    if (role === 'student') {
      await requireAccess(this.d.access, this.d.clock, input.userId, input.courseId);
      outline = await loadEnrolledOutline(this.d.outlines, input.courseId);
    } else if (role === 'director') {
      // FR-030: la Dirección revisa cursos en revisión además de los publicados; borradores y rechazados no.
      outline = await loadOutline(this.d.outlines, input.courseId, { draft: true, fresh: true });
      draft = true;
      const status = outline.status ?? 'published';
      if (status !== 'in_review' && status !== 'published' && status !== 'coming_soon') {
        throw new DomainError('NOT_FOUND', 'El curso no está disponible');
      }
    } else {
      const own = await loadOutline(this.d.outlines, input.courseId, {
        draft: true,
        fresh: true,
      }).catch((err: unknown) => {
        // A quien no es dueña ni Dirección no se le revela si el curso existe.
        if (err instanceof DomainError && err.code === 'NOT_FOUND') return null;
        throw err;
      });
      // La dueña revisa en su panel un curso aún no publicado; en el reproductor ve su curso vivo y su borrador.
      const live = (own?.status ?? 'published') === 'published' || own?.status === 'coming_soon';
      if (own?.teacherId === input.userId && live) {
        outline = own;
        draft = true;
      } else {
        // Otra docente: como alumna inscrita, y solo lo publicado.
        await requireAccess(this.d.access, this.d.clock, input.userId, input.courseId);
        outline = await loadEnrolledOutline(this.d.outlines, input.courseId);
      }
    }
    let lesson = findLesson(outline, input.lessonId);
    if (!lesson.videoUid) {
      // La copia del temario puede ser de antes de que el video quedara listo: se relee (con tope) antes de avisar.
      const fresh = await (
        draft
          ? loadOutline(this.d.outlines, input.courseId, { fresh: true, draft: true })
          : loadEnrolledOutline(this.d.outlines, input.courseId, { fresh: true })
      ).catch(() => null);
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
