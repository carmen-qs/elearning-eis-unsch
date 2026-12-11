import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { TranscriberError } from '../../../src/application/ports/index.js';
import { CaptionsAdminUseCase } from '../../../src/application/use-cases/captions-admin.js';
import { TranscribeLessonUseCase } from '../../../src/application/use-cases/transcribe-lesson.js';
import {
  applyCatalogEvent,
  type CatalogEvent,
} from '../../../src/application/use-cases/catalog-events.js';
import { DomainError } from '../../../src/domain/errors.js';
import {
  FakeExtractor,
  MemoryCaptions,
  MemoryCaptionsStore,
  MemoryLock,
  MemoryQuota,
  ScriptedTranscriber,
} from '../../support/captions-fakes.js';
import { FakeClock, MemoryChunks, silentLogger } from '../../support/fakes.js';

const COURSE = randomUUID();
const LESSON = randomUUID();
const VIDEO = 'a'.repeat(32);
const ready = (over: Partial<CatalogEvent['payload']> = {}): CatalogEvent => ({
  type: 'lesson.video.ready',
  payload: {
    lessonId: LESSON,
    courseId: COURSE,
    videoId: VIDEO,
    durationSeconds: 1_250,
    replacedVideoId: null,
    ...over,
  },
});

function setup() {
  const clock = new FakeClock();
  const repo = new MemoryCaptions();
  const store = new MemoryCaptionsStore();
  const extractor = new FakeExtractor();
  const transcriber = new ScriptedTranscriber();
  const quota = new MemoryQuota();
  const lock = new MemoryLock();
  const chunks = new MemoryChunks();
  const ingested: Array<{ lessonId: string; courseId: string; videoUid: string }> = [];
  const uc = new TranscribeLessonUseCase({
    repo,
    store,
    extractor,
    transcriber,
    quota,
    lock,
    ingest: {
      execute: async (i) => {
        ingested.push(i);
        return 'ingested';
      },
    },
    clock,
    logger: silentLogger,
    partSeconds: 600,
  });
  const events = { repo, chunks, store, clock };
  return { clock, repo, store, extractor, transcriber, quota, lock, chunks, ingested, uc, events };
}

describe('TranscribeLessonUseCase', () => {
  let s: ReturnType<typeof setup>;
  beforeEach(async () => {
    s = setup();
    await applyCatalogEvent(s.events, ready());
  });

  it('transcribe por partes, guarda el VTT con minutos absolutos e ingesta', async () => {
    expect(await s.uc.runOnce()).toBe('ready');
    const vtt = s.store.vtts.get(VIDEO)!;
    expect(vtt).toContain('00:00:01.000 --> 00:00:03.000\nParte 0');
    expect(vtt).toContain('00:10:01.000 --> 00:10:03.000\nParte 1');
    expect(vtt).toContain('00:20:01.000 --> 00:20:03.000\nParte 2');
    // 1 250 s = 600 + 600 + 50 → 3 solicitudes
    expect(s.quota.reserved).toEqual([{ seconds: 1_250, requests: 3 }]);
    expect(s.ingested).toEqual([{ lessonId: LESSON, courseId: COURSE, videoUid: VIDEO }]);
    expect((await s.repo.listCourse(COURSE))[0]).toMatchObject({
      status: 'ready',
      lastError: null,
    });
    expect(s.lock.held).toBe(false);
    expect(await s.uc.runOnce()).toBe('idle');
  });

  it('cada solicitud reserva al menos 10 s', async () => {
    await applyCatalogEvent(
      s.events,
      ready({ lessonId: randomUUID(), videoId: 'b'.repeat(32), durationSeconds: 603 }),
    );
    await s.uc.runOnce();
    await s.uc.runOnce();
    expect(s.quota.reserved.at(-1)).toEqual({ seconds: 610, requests: 2 });
  });

  it('una transcripción a la vez: con el candado tomado no hace nada', async () => {
    s.lock.held = true;
    expect(await s.uc.runOnce()).toBe('busy');
    expect(s.transcriber.calls).toBe(0);
  });

  it('error del proveedor → reintento con espera; el error guardado no lleva URLs ni llaves', async () => {
    s.transcriber.before = () => {
      throw new TranscriberError(
        'Groq respondió 500 en https://almacen.invalid/x?X-Amz-Signature=abc con gsk_1234567890abcdef',
        500,
      );
    };
    expect(await s.uc.runOnce()).toBe('retry');
    const [row] = await s.repo.listCourse(COURSE);
    expect(row).toMatchObject({ status: 'pending', attempts: 1 });
    expect(row!.nextAttemptAt!.getTime() - s.clock.now().getTime()).toBe(60_000);
    expect(row!.lastError).not.toMatch(/https?:|X-Amz|gsk_/);
    expect(row!.lastError!.length).toBeLessThanOrEqual(200);
    expect(s.store.vtts.size).toBe(0);
    // antes de la espera no se reintenta
    expect(await s.uc.runOnce()).toBe('idle');
  });

  it('al sexto fallo queda `failed`; la dueña o la Dirección lo reintentan', async () => {
    s.transcriber.before = () => {
      throw new TranscriberError('caído', 503);
    };
    for (let i = 0; i < 6; i++) {
      s.clock.current = new Date(s.clock.current.getTime() + 13 * 3_600_000);
      await s.uc.runOnce();
    }
    expect((await s.repo.listCourse(COURSE))[0]).toMatchObject({ status: 'failed', attempts: 6 });
    const admin = new CaptionsAdminUseCase({
      repo: s.repo,
      owners: { teacherOf: async () => 'dueña' },
      clock: s.clock,
    });
    await expect(
      admin.retry({ userId: 'otra', role: 'teacher', courseId: COURSE, lessonId: LESSON }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await admin.retry({ userId: 'dueña', role: 'teacher', courseId: COURSE, lessonId: LESSON });
    expect((await s.repo.listCourse(COURSE))[0]).toMatchObject({ status: 'pending', attempts: 0 });
    const again = await admin
      .retry({ userId: 'x', role: 'director', courseId: COURSE, lessonId: LESSON })
      .catch((e: unknown) => e);
    expect(again).toBeInstanceOf(DomainError);
    expect((again as DomainError).code).toBe('CAPTIONS_NOT_FAILED');
    s.transcriber.before = undefined;
    expect(await s.uc.runOnce()).toBe('ready');
  });

  it('cuota agotada o 429: se aplaza sin contar intento', async () => {
    const at = new Date(s.clock.now().getTime() + 1_800_000);
    s.quota.denyUntil = at;
    expect(await s.uc.runOnce()).toBe('deferred');
    expect((await s.repo.listCourse(COURSE))[0]).toMatchObject({
      status: 'pending',
      attempts: 0,
      nextAttemptAt: at,
    });
    s.quota.denyUntil = null;
    s.clock.current = at;
    s.transcriber.before = () => {
      throw new TranscriberError('Demasiadas solicitudes', 429, 120);
    };
    expect(await s.uc.runOnce()).toBe('deferred');
    const [row] = await s.repo.listCourse(COURSE);
    expect(row).toMatchObject({ attempts: 0 });
    expect(row!.nextAttemptAt!.getTime() - at.getTime()).toBe(120_000);
  });

  it('si el video se reemplaza durante el trabajo, el resultado se descarta', async () => {
    s.transcriber.before = async (part) => {
      if (part === 1) await applyCatalogEvent(s.events, ready({ videoId: 'c'.repeat(32) }));
    };
    expect(await s.uc.runOnce()).toBe('discarded');
    expect(s.store.vtts.size).toBe(0);
    expect(s.ingested).toEqual([]);
    expect((await s.repo.listCourse(COURSE))[0]).toMatchObject({ status: 'pending', attempts: 0 });
  });
});

describe('eventos del catálogo', () => {
  it('ready es idempotente por clase+video y reinicia con otro video; removed borra todo', async () => {
    const s = setup();
    expect(await applyCatalogEvent(s.events, ready())).toBe('created');
    expect(await applyCatalogEvent(s.events, ready())).toBe('unchanged');
    await s.uc.runOnce();
    await s.chunks.replaceLesson({
      lessonId: LESSON,
      courseId: COURSE,
      sourceHash: 'h',
      embeddingModel: 'm',
      chunks: [],
    });
    expect(await applyCatalogEvent(s.events, ready({ videoId: 'd'.repeat(32) }))).toBe('reset');
    await s.store.put('d'.repeat(32), 'WEBVTT\n');
    expect((await s.repo.listCourse(COURSE))[0]).toMatchObject({ status: 'pending', attempts: 0 });

    expect(
      await applyCatalogEvent(s.events, {
        type: 'lesson.video.removed',
        payload: { lessonId: LESSON, courseId: COURSE, videoId: 'd'.repeat(32) },
      }),
    ).toBe('removed');
    expect(await s.repo.listCourse(COURSE)).toEqual([]);
    expect(s.chunks.transcripts.has(LESSON)).toBe(false);
    expect(s.store.vtts.has('d'.repeat(32))).toBe(false);
    // el VTT del video reemplazado lo borra la limpieza del catálogo (todo el prefijo del video)
    expect(s.store.vtts.has(VIDEO)).toBe(true);
    expect(await applyCatalogEvent(s.events, { type: 'course.published', payload: {} })).toBe(
      'ignored',
    );
  });

  it('removed de una clase demo (UID de prueba de Stream, FR-026): borra la transcripción sin tocar el almacén', async () => {
    const s = setup();
    await s.chunks.replaceLesson({
      lessonId: LESSON,
      courseId: COURSE,
      sourceHash: 'h',
      embeddingModel: 'm',
      chunks: [],
    });
    expect(
      await applyCatalogEvent(s.events, {
        type: 'lesson.video.removed',
        payload: { lessonId: LESSON, courseId: COURSE, videoId: 'demo0a1b0001x' },
      }),
    ).toBe('removed');
    expect(s.chunks.transcripts.has(LESSON)).toBe(false);
  });
});

describe('spec 017 (R-08): video en el borrador de un curso vivo', () => {
  const NEW = 'b'.repeat(32);
  const staged = (over: Partial<CatalogEvent['payload']> = {}): CatalogEvent => ({
    type: 'lesson.video.staged',
    payload: { lessonId: LESSON, courseId: COURSE, videoId: NEW, durationSeconds: 90, ...over },
  });

  it('staged genera el VTT sin tocar los subtítulos vigentes de la clase ni el RAG', async () => {
    const s = setup();
    await applyCatalogEvent(s.events, ready());
    expect(await s.uc.runOnce()).toBe('ready');
    s.ingested.length = 0;

    expect(await applyCatalogEvent(s.events, staged())).toBe('created');
    expect(await applyCatalogEvent(s.events, staged())).toBe('unchanged');
    expect(await s.uc.runOnce()).toBe('ready');
    expect(s.store.vtts.has(NEW)).toBe(true);
    expect(s.ingested).toEqual([]);
    // La clase sigue con su video vigente y sus subtítulos.
    expect(s.repo.rows.get(LESSON)).toMatchObject({ videoId: VIDEO, status: 'ready' });
    expect((await s.repo.listCourse(COURSE)).find((r) => r.lessonId === LESSON)).toMatchObject({
      status: 'ready',
    });
  });

  it('al aprobar (ready del mismo video) se ingiere el RAG sin volver a transcribir', async () => {
    const s = setup();
    await applyCatalogEvent(s.events, staged());
    expect(await s.uc.runOnce()).toBe('ready');
    const calls = s.transcriber.calls;

    await applyCatalogEvent(
      s.events,
      ready({ videoId: NEW, durationSeconds: 90, replacedVideoId: VIDEO }),
    );
    expect(s.repo.staged.size).toBe(0);
    expect(await s.uc.runOnce()).toBe('ready');
    expect(s.transcriber.calls).toBe(calls);
    expect(s.ingested).toEqual([{ lessonId: LESSON, courseId: COURSE, videoUid: NEW }]);
    expect(s.repo.rows.get(LESSON)).toMatchObject({ videoId: NEW, status: 'ready' });
  });
});
