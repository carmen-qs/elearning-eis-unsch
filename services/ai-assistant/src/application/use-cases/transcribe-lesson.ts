import { scrubSecrets } from '@eis/shared';
import { afterFailure, deferUntil, type Schedule } from '../../domain/retry-policy.js';
import { buildVtt, toAbsoluteCues, type PartTranscript } from '../../domain/vtt.js';
import {
  TranscriberError,
  type AppLogger,
  type AudioExtractor,
  type CaptionsJob,
  type CaptionsRepository,
  type CaptionsStore,
  type Clock,
  type Transcriber,
  type TranscriptionLock,
  type TranscriptionQuota,
} from '../ports/index.js';
import type { IngestOutcome } from './ingest-transcript.js';

export interface TranscribeDeps {
  repo: CaptionsRepository;
  store: CaptionsStore;
  extractor: AudioExtractor;
  transcriber: Transcriber;
  quota: TranscriptionQuota;
  lock: TranscriptionLock;
  ingest: {
    execute(i: { lessonId: string; courseId: string; videoUid: string }): Promise<IngestOutcome>;
  };
  clock: Clock;
  logger: AppLogger;
  /** Duración de cada parte de audio (10 min ≈ 2 MB en Opus 24 kbps, muy por debajo de 25 MB). */
  partSeconds?: number;
  leaseMs?: number;
}

export type TranscribeOutcome =
  'idle' | 'busy' | 'ready' | 'deferred' | 'retry' | 'failed' | 'discarded';

/** Mínimo facturado por solicitud (Groq). */
export const MIN_BILLED_SECONDS = 10;
const LEASE_MS = 30 * 60_000;
const SOURCE_TTL_SECONDS = 3_600;

class Superseded extends Error {}

/** `lastError`: código y mensaje corto, sin URLs (firmadas) ni llaves. */
export function safeError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const status = err instanceof TranscriberError ? `HTTP ${err.status}: ` : '';
  const plain = `${status}${raw}`
    .replace(/https?:\/\/\S+/g, '[url]')
    .replace(/gsk_[A-Za-z0-9_]*/g, '[llave]');
  return scrubSecrets(plain).slice(0, 200);
}

/**
 * US3: una clase a la vez en todo el sistema. Reserva la cuota del proveedor, extrae el audio por partes, transcribe,
 * arma el VTT con minutos absolutos, lo guarda junto al video y alimenta el RAG. Si el video cambió mientras tanto,
 * descarta el resultado.
 */
export class TranscribeLessonUseCase {
  constructor(private readonly d: TranscribeDeps) {}

  async runOnce(): Promise<TranscribeOutcome> {
    const token = await this.d.lock.acquire();
    if (!token) return 'busy';
    // El candado vence a los 120 s: se renueva mientras dure el trabajo (una parte puede tardar más).
    const keepAlive = setInterval(
      () => void this.d.lock.renew(token).catch(() => undefined),
      30_000,
    );
    keepAlive.unref?.();
    try {
      const job = await this.d.repo.claimNext(this.d.clock.now(), this.d.leaseMs ?? LEASE_MS);
      if (!job) return 'idle';
      return await this.process(job, token);
    } finally {
      clearInterval(keepAlive);
      await this.d.lock.release(token);
    }
  }

  private async schedule(job: CaptionsJob, s: Schedule, lastError: string | null) {
    await this.d.repo.reschedule(
      job.lessonId,
      job.videoId,
      { ...s, lastError },
      this.d.clock.now(),
    );
  }

  private async process(job: CaptionsJob, token: string): Promise<TranscribeOutcome> {
    // Spec 017: el VTT ya existe (se generó en el borrador): al aprobarse solo falta el RAG.
    if (!job.staged && (await this.d.store.has(job.videoId))) {
      try {
        await this.d.ingest.execute({
          lessonId: job.lessonId,
          courseId: job.courseId,
          videoUid: job.videoId,
        });
        await this.d.repo.markReady(job.lessonId, job.videoId, this.d.clock.now());
        return 'ready';
      } catch (err) {
        const next = afterFailure(job.attempts, this.d.clock.now());
        await this.schedule(job, next, safeError(err));
        return next.status === 'failed' ? 'failed' : 'retry';
      }
    }
    const partSeconds = this.d.partSeconds ?? 600;
    const parts: number[] = [];
    for (let off = 0; off < job.durationSeconds; off += partSeconds) {
      parts.push(Math.min(partSeconds, job.durationSeconds - off));
    }
    const seconds = Math.ceil(parts.reduce((n, p) => n + Math.max(MIN_BILLED_SECONDS, p), 0));
    const reserved = await this.d.quota.reserve(
      { seconds, requests: parts.length },
      this.d.clock.now(),
    );
    if (!reserved.ok) {
      await this.schedule(
        job,
        deferUntil(job.attempts, reserved.retryAt),
        'Límite del proveedor de transcripción alcanzado; se reintentará',
      );
      return 'deferred';
    }

    try {
      const source = await this.d.store.sourceUrl(job.videoId, SOURCE_TTL_SECONDS);
      const transcripts: PartTranscript[] = [];
      for await (const part of this.d.extractor.extract(source, partSeconds, job.durationSeconds)) {
        const segments = await this.d.transcriber.transcribe(part.bytes, part.mime, 'es');
        transcripts.push({ offsetSeconds: part.offsetSeconds, segments });
        const until = new Date(this.d.clock.now().getTime() + (this.d.leaseMs ?? LEASE_MS));
        await this.d.lock.renew(token);
        if (!(await this.d.repo.renewLease(job.lessonId, job.videoId, until)))
          throw new Superseded();
      }
      if (!(await this.d.repo.isCurrent(job.lessonId, job.videoId))) throw new Superseded();
      await this.d.store.put(job.videoId, buildVtt(toAbsoluteCues(transcripts)));
      // Un video del borrador (spec 017) no alimenta el RAG hasta que la Dirección lo aprueba.
      if (!job.staged) {
        await this.d.ingest.execute({
          lessonId: job.lessonId,
          courseId: job.courseId,
          videoUid: job.videoId,
        });
      }
      await this.d.repo.markReady(job.lessonId, job.videoId, this.d.clock.now());
      this.d.logger.info({ lessonId: job.lessonId, parts: parts.length }, 'subtítulos listos');
      return 'ready';
    } catch (err) {
      if (err instanceof Superseded || !(await this.d.repo.isCurrent(job.lessonId, job.videoId))) {
        this.d.logger.info(
          { lessonId: job.lessonId },
          'video reemplazado: transcripción descartada',
        );
        return 'discarded';
      }
      const now = this.d.clock.now();
      if (err instanceof TranscriberError && err.status === 429) {
        const at = new Date(now.getTime() + (err.retryAfterSeconds ?? 60) * 1000);
        await this.schedule(job, deferUntil(job.attempts, at), safeError(err));
        return 'deferred';
      }
      const next = afterFailure(job.attempts, now);
      await this.schedule(job, next, safeError(err));
      this.d.logger.warn(
        { lessonId: job.lessonId, attempts: next.attempts, error: safeError(err) },
        'transcripción fallida',
      );
      return next.status === 'failed' ? 'failed' : 'retry';
    }
  }
}
