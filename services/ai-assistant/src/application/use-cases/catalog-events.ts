import type { CaptionsRepository, CaptionsStore, ChunkRepository, Clock } from '../ports/index.js';

export interface CatalogEvent {
  type: string;
  payload: Record<string, unknown>;
}

export interface CatalogEventDeps {
  repo: CaptionsRepository;
  chunks: ChunkRepository;
  store: CaptionsStore;
  clock: Clock;
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
/** Ids de video del almacenamiento propio (spec 015); los UID de Stream (p. ej. los de prueba de la demo) no tienen VTT. */
const STORAGE_VIDEO_ID = /^[0-9a-f]{32}$/;

/**
 * Eventos del catálogo para los subtítulos (idempotentes): `lesson.video.ready` crea o reinicia el trabajo;
 * `lesson.video.removed` borra fragmentos, transcripción, fila y VTT; `lesson.video.staged` (spec 017) solo genera
 * el VTT de un video del borrador.
 */
export async function applyCatalogEvent(
  d: CatalogEventDeps,
  e: CatalogEvent,
): Promise<'created' | 'reset' | 'unchanged' | 'removed' | 'ignored'> {
  const lessonId = str(e.payload['lessonId']);
  const courseId = str(e.payload['courseId']);
  if (e.type === 'lesson.video.ready' || e.type === 'lesson.video.staged') {
    const videoId = str(e.payload['videoId']);
    const durationSeconds = Number(e.payload['durationSeconds']);
    if (!lessonId || !courseId || !videoId || !(durationSeconds > 0)) return 'ignored';
    if (e.type === 'lesson.video.staged') {
      // Spec 017 (R-08): subtítulos para la revisión de la Dirección; el RAG espera a la aprobación.
      return d.repo.upsertStaged({
        lessonId,
        courseId,
        videoId,
        durationSeconds,
        now: d.clock.now(),
      });
    }
    await d.repo.removeStaged(videoId);
    return d.repo.upsertForVideo({
      lessonId,
      courseId,
      videoId,
      durationSeconds,
      now: d.clock.now(),
    });
  }
  if (e.type === 'lesson.video.removed') {
    if (!lessonId) return 'ignored';
    const had = await d.repo.removeLesson(lessonId);
    await d.chunks.removeLesson(lessonId);
    const videoId = str(e.payload['videoId']) ?? had;
    if (videoId && STORAGE_VIDEO_ID.test(videoId)) await d.store.remove(videoId);
    return 'removed';
  }
  return 'ignored';
}
