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

export const PLAYBACK_TTL_SECONDS = 3600;

export interface PlaybackDeps {
  access: AccessStore;
  outlines: OutlineSource;
  signer: VideoSigner;
  reader: ProgressReader;
  heartbeats: HeartbeatStore;
  clock: Clock;
  ttlSeconds?: number;
}

/** US1: URL firmada de 1 h solo para inscritos, con la posición de retoma. */
export class PlaybackUseCase {
  constructor(private readonly d: PlaybackDeps) {}

  async execute(input: { userId: string; courseId: string; lessonId: string }) {
    await requireAccess(this.d.access, this.d.clock, input.userId, input.courseId);
    const outline = await loadOutline(this.d.outlines, input.courseId);
    const lesson = findLesson(outline, input.lessonId);
    if (!lesson.videoUid) {
      throw new DomainError('VIDEO_NOT_AVAILABLE', 'El video de esta clase aún no está disponible');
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
      url: signed.url,
      embedUrl: signed.embedUrl,
      expiresAt: signed.expiresAt.toISOString(),
      // Una clase ya completada vuelve a empezar (DA-P5).
      resumePositionSeconds: completed ? 0 : position,
      completed,
    };
  }
}
