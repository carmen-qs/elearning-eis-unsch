import { randomUUID } from 'node:crypto';
import { assessProbe, videoObjectKey } from '../../../domain/lesson-video.js';
import type { Clock } from '../../ports/clock.js';
import type { LessonVideoRepository } from '../../ports/lesson-video-repository.js';
import type { AppLogger } from '../../ports/logger.js';
import type { MediaProbe } from '../../ports/media-probe.js';
import type { VideoStorage } from '../../ports/video-storage.js';

/**
 * Trabajos en segundo plano del video (spec 015). Corren en cada instancia; el *lease* y `SKIP LOCKED` en la base
 * evitan que dos procesen la misma fila, así que escalan horizontalmente sin estado local.
 */
export interface VideoJobDeps {
  repo: LessonVideoRepository;
  storage: VideoStorage;
  probe: MediaProbe;
  clock: Clock;
  logger: AppLogger;
  maxSeconds: number;
  /** Tiempo que una instancia se reserva un video para validarlo. */
  leaseMs: number;
  /** Despierta al relé del outbox. */
  kick: () => void;
}

export const REJECT_MISSING = 'No se encontró el archivo subido: vuelve a subirlo';

/**
 * FR-005: valida en el servidor el siguiente video `processing`. Un archivo ilegible o no compatible se rechaza;
 * un error de E/S se lanza sin tocar la fila (el *lease* vence y se reintenta).
 */
export async function validateNextVideo(
  deps: VideoJobDeps,
): Promise<'none' | 'ready' | 'rejected'> {
  const v = await deps.repo.claimProcessing(deps.clock.now(), deps.leaseMs);
  if (!v) return 'none';
  const key = videoObjectKey(v.id);
  const head = await deps.storage.head(key);
  if (!head) {
    await deps.repo.markRejected(v.id, REJECT_MISSING);
    deps.logger.warn(
      { videoId: v.id, lessonId: v.lessonId },
      'video: objeto inexistente, rechazado',
    );
    return 'rejected';
  }
  const probe = await deps.probe.probe(head.sizeBytes, (offset, length) =>
    deps.storage.readRange(key, offset, length),
  );
  const verdict = assessProbe(probe, v.contentType, deps.maxSeconds);
  if (!verdict.ok) {
    await deps.repo.markRejected(v.id, verdict.reason);
    deps.logger.info(
      {
        videoId: v.id,
        lessonId: v.lessonId,
        container: probe.container,
        videoCodec: probe.videoCodec,
      },
      'video: rechazado',
    );
    return 'rejected';
  }
  const ready = await deps.repo.markReady(
    v.id,
    verdict.durationSeconds,
    deps.clock.now(),
    `video-${randomUUID()}`,
  );
  if (ready) {
    deps.kick();
    deps.logger.info(
      { videoId: v.id, lessonId: ready.lessonId, replacedVideoId: ready.replacedVideoId },
      'video: listo',
    );
  }
  return 'ready';
}

const DELETE_BATCH = 20;
const TERMINAL_RETENTION_MS = 30 * 86_400_000;
/** Spec 017 (T023): videos de borradores que ya no se usan. */
const ORPHAN_STAGED_RETENTION_MS = 7 * 86_400_000;

/** FR-007 y FR-024: vence subidas abandonadas, borra objetos huérfanos y purga el historial viejo. */
export async function cleanupVideos(
  deps: Pick<VideoJobDeps, 'repo' | 'storage' | 'clock' | 'logger'>,
): Promise<{
  expired: number;
  deleted: number;
  failed: number;
  purged: number;
  orphanStaged: number;
}> {
  const now = deps.clock.now();
  const expired = await deps.repo.expireDue(now);
  let deleted = 0;
  let failed = 0;
  for (const id of await deps.repo.takeDeletions(DELETE_BATCH)) {
    try {
      await deps.storage.deleteVideo(id);
      await deps.repo.deletionDone(id);
      deleted++;
    } catch (err) {
      failed++;
      await deps.repo.deletionFailed(id);
      deps.logger.warn(
        { videoId: id, err: err instanceof Error ? err.message : String(err) },
        'video: no se pudo borrar, se reintentará',
      );
    }
  }
  const purged = await deps.repo.purgeTerminal(new Date(now.getTime() - TERMINAL_RETENTION_MS));
  const orphanStaged = await deps.repo.purgeOrphanStaged(
    new Date(now.getTime() - ORPHAN_STAGED_RETENTION_MS),
  );
  return { expired, deleted, failed, purged, orphanStaged };
}
