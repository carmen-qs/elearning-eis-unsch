import { beforeEach, describe, expect, it } from 'vitest';
import {
  cancelVideoUpload,
  completeVideoUpload,
  createVideoUpload,
  getVideoUpload,
  listCourseVideos,
  presignUploadParts,
  removeLessonVideo,
  type VideoActor,
  type VideoDeps,
} from '../../../src/application/use-cases/video/upload.js';
import { DomainError } from '../../../src/domain/errors.js';
import { MIN_PART_BYTES, videoObjectKey } from '../../../src/domain/lesson-video.js';
import { FakeClock } from '../../support/fakes/index.js';
import { FakeVideoStorage, InMemoryLessonVideoRepository } from '../../support/fakes/video.js';

const COURSE = '11111111-1111-4111-8111-111111111111';
const LESSON = '22222222-2222-4222-8222-222222222222';
const OWNER: VideoActor = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', role: 'teacher' };
const OTHER: VideoActor = { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', role: 'teacher' };
const DIRECTOR: VideoActor = { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', role: 'director' };

let repo: InMemoryLessonVideoRepository;
let storage: FakeVideoStorage;
let clock: FakeClock;
let deps: VideoDeps;
let ids: number;
let kicks: number;

beforeEach(() => {
  repo = new InMemoryLessonVideoRepository();
  repo.addLesson({ lessonId: LESSON, courseId: COURSE, teacherId: OWNER.id });
  storage = new FakeVideoStorage();
  clock = new FakeClock();
  ids = 0;
  kicks = 0;
  deps = {
    repo,
    storage,
    clock,
    newVideoId: () => (++ids).toString(16).padStart(32, '0'),
    limits: { maxBytes: 2_147_483_648, maxSeconds: 3_600 },
    presignTtlSeconds: 3_600,
    kick: () => kicks++,
    kickValidation: () => undefined,
    drafts: { prepare: async () => undefined },
  };
});

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (err) {
    return err instanceof DomainError ? err.code : String(err);
  }
};

const base = {
  courseId: COURSE,
  lessonId: LESSON,
  fileName: 'clase-1.mp4',
  contentType: 'video/mp4',
  sizeBytes: 50_000_000,
  durationSeconds: 600,
  requestId: 'req-1',
};

describe('crear subida', () => {
  it('simple (≤ 100 MB): URL prefirmada de 1 h con su Content-Type', async () => {
    const r = await createVideoUpload(deps, { ...base, actor: OWNER });
    expect(r).toMatchObject({ mode: 'single', headers: { 'Content-Type': 'video/mp4' } });
    expect(r.uploadId).toMatch(/^[a-f0-9]{32}$/);
    expect(r.mode === 'single' && r.url).toContain(videoObjectKey(r.uploadId));
    expect(new Date(r.expiresAt).getTime() - clock.now().getTime()).toBe(3_600_000);
    expect(repo.videos.get(r.uploadId)).toMatchObject({
      status: 'uploading',
      multipartUploadId: null,
      partSizeBytes: null,
      declaredDurationSeconds: 600,
    });
  });

  it('multipart (> 100 MB): crea el multipart y devuelve tamaño y cantidad de partes', async () => {
    const r = await createVideoUpload(deps, {
      ...base,
      sizeBytes: 500 * 1024 * 1024,
      actor: OWNER,
    });
    expect(r).toMatchObject({ mode: 'multipart', partSize: MIN_PART_BYTES, partCount: 50 });
    expect(repo.videos.get(r.uploadId)?.multipartUploadId).toBe('mp-1');
    // la subida vence a las 24 h
    expect(new Date(r.expiresAt).getTime() - clock.now().getTime()).toBe(24 * 3_600_000);
  });

  it('la Dirección también puede; otra docente recibe 403 y una clase inexistente 404', async () => {
    expect(await codeOf(createVideoUpload(deps, { ...base, actor: DIRECTOR }))).toBe('ok');
    expect(await codeOf(createVideoUpload(deps, { ...base, actor: OTHER }))).toBe('FORBIDDEN');
    expect(
      await codeOf(
        createVideoUpload(deps, {
          ...base,
          lessonId: '33333333-3333-4333-8333-333333333333',
          actor: OWNER,
        }),
      ),
    ).toBe('NOT_FOUND');
  });

  it('valida tipo, tamaño y duración antes de crear nada', async () => {
    expect(
      await codeOf(
        createVideoUpload(deps, { ...base, contentType: 'video/quicktime', actor: OWNER }),
      ),
    ).toBe('VIDEO_TYPE');
    expect(await codeOf(createVideoUpload(deps, { ...base, sizeBytes: 3e9, actor: OWNER }))).toBe(
      'VIDEO_TOO_LARGE',
    );
    expect(
      await codeOf(createVideoUpload(deps, { ...base, durationSeconds: 3700, actor: OWNER })),
    ).toBe('VIDEO_TOO_LONG');
    expect(repo.videos.size).toBe(0);
    expect(storage.uploads.size).toBe(0);
  });

  it('una subida nueva cancela la anterior en curso (sus objetos van a la cola de borrado)', async () => {
    const a = await createVideoUpload(deps, { ...base, actor: OWNER });
    const b = await createVideoUpload(deps, { ...base, actor: OWNER });
    expect(repo.videos.get(a.uploadId)?.status).toBe('cancelled');
    expect(repo.videos.get(b.uploadId)?.status).toBe('uploading');
    expect(repo.deletions.has(a.uploadId)).toBe(true);
  });

  it('si hay un video procesándose responde VIDEO_PROCESSING y aborta el multipart recién creado', async () => {
    const a = await createVideoUpload(deps, { ...base, actor: OWNER });
    await repo.leaveUploading(a.uploadId, 'processing');
    expect(
      await codeOf(
        createVideoUpload(deps, { ...base, sizeBytes: 200 * 1024 * 1024, actor: OWNER }),
      ),
    ).toBe('VIDEO_PROCESSING');
    expect(storage.deleted).toHaveLength(1);
    expect(repo.videos.size).toBe(1);
  });
});

describe('partes, estado y reanudación', () => {
  it('prefirma de 1 a 20 partes dentro del rango; fuera de rango es un error de validación', async () => {
    const up = await createVideoUpload(deps, {
      ...base,
      sizeBytes: 500 * 1024 * 1024,
      actor: OWNER,
    });
    const r = await presignUploadParts(deps, {
      courseId: COURSE,
      lessonId: LESSON,
      uploadId: up.uploadId,
      partNumbers: [1, 2, 3],
      actor: OWNER,
    });
    expect(r.parts.map((p) => p.partNumber)).toEqual([1, 2, 3]);
    expect(r.parts[0]?.url).toContain('partNumber=1');
    expect(
      await codeOf(
        presignUploadParts(deps, {
          courseId: COURSE,
          lessonId: LESSON,
          uploadId: up.uploadId,
          partNumbers: [51],
          actor: OWNER,
        }),
      ),
    ).toBe('VALIDATION_ERROR');
  });

  it('una subida simple no tiene partes (UPLOAD_CLOSED)', async () => {
    const up = await createVideoUpload(deps, { ...base, actor: OWNER });
    expect(
      await codeOf(
        presignUploadParts(deps, {
          courseId: COURSE,
          lessonId: LESSON,
          uploadId: up.uploadId,
          partNumbers: [1],
          actor: OWNER,
        }),
      ),
    ).toBe('UPLOAD_CLOSED');
  });

  it('el estado lista las partes ya subidas (para reanudar tras cerrar la pestaña)', async () => {
    const up = await createVideoUpload(deps, {
      ...base,
      sizeBytes: 500 * 1024 * 1024,
      actor: OWNER,
    });
    storage.putPart('mp-1', 1);
    storage.putPart('mp-1', 2);
    const s = await getVideoUpload(deps, {
      courseId: COURSE,
      lessonId: LESSON,
      uploadId: up.uploadId,
      actor: OWNER,
    });
    expect(s).toMatchObject({
      status: 'uploading',
      mode: 'multipart',
      partCount: 50,
      completedParts: [
        { partNumber: 1, etag: '"etag-1"' },
        { partNumber: 2, etag: '"etag-2"' },
      ],
    });
  });
});

describe('completar y cancelar', () => {
  it('simple: verifica con HEAD el tamaño y pasa a processing', async () => {
    const up = await createVideoUpload(deps, { ...base, actor: OWNER });
    const ref = { courseId: COURSE, lessonId: LESSON, uploadId: up.uploadId, actor: OWNER };
    // aún no se subió nada
    expect(await codeOf(completeVideoUpload(deps, { ...ref, parts: [] }))).toBe(
      'UPLOAD_INCOMPLETE',
    );
    storage.objects.set(videoObjectKey(up.uploadId), {
      size: 49_000_000,
      contentType: 'video/mp4',
    });
    expect(await codeOf(completeVideoUpload(deps, { ...ref, parts: [] }))).toBe(
      'UPLOAD_INCOMPLETE',
    );
    storage.objects.set(videoObjectKey(up.uploadId), {
      size: 50_000_000,
      contentType: 'video/mp4',
    });
    expect(await completeVideoUpload(deps, { ...ref, parts: [] })).toEqual({
      status: 'processing',
    });
    expect(repo.videos.get(up.uploadId)?.status).toBe('processing');
    // reintentar el mismo cierre es idempotente
    expect(await completeVideoUpload(deps, { ...ref, parts: [] })).toEqual({
      status: 'processing',
    });
  });

  it('multipart: exige todas las partes con su ETag', async () => {
    const size = 120 * 1024 * 1024;
    const up = await createVideoUpload(deps, { ...base, sizeBytes: size, actor: OWNER });
    const ref = { courseId: COURSE, lessonId: LESSON, uploadId: up.uploadId, actor: OWNER };
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) storage.putPart('mp-1', n);
    const parts = Array.from({ length: 12 }, (_, i) => ({
      partNumber: i + 1,
      etag: `"etag-${i + 1}"`,
    }));
    expect(await codeOf(completeVideoUpload(deps, { ...ref, parts: parts.slice(0, 11) }))).toBe(
      'UPLOAD_INCOMPLETE',
    );
    expect(
      await codeOf(
        completeVideoUpload(deps, {
          ...ref,
          parts: [...parts.slice(0, 11), { partNumber: 12, etag: '"x"' }],
        }),
      ),
    ).toBe('UPLOAD_INCOMPLETE');
    storage.completedSize = size;
    expect(await completeVideoUpload(deps, { ...ref, parts })).toEqual({ status: 'processing' });
  });

  it('una subida vencida o cancelada ya no se completa', async () => {
    const up = await createVideoUpload(deps, { ...base, actor: OWNER });
    const ref = { courseId: COURSE, lessonId: LESSON, uploadId: up.uploadId, actor: OWNER };
    clock.advance(24 * 3_600_000 + 1);
    expect(await codeOf(completeVideoUpload(deps, { ...ref, parts: [] }))).toBe('UPLOAD_CLOSED');
    const up2 = await createVideoUpload(deps, { ...base, actor: OWNER });
    const ref2 = { ...ref, uploadId: up2.uploadId };
    await cancelVideoUpload(deps, ref2);
    expect(repo.videos.get(up2.uploadId)?.status).toBe('cancelled');
    expect(repo.deletions.has(up2.uploadId)).toBe(true);
    expect(await codeOf(cancelVideoUpload(deps, ref2))).toBe('UPLOAD_CLOSED');
    expect(await codeOf(completeVideoUpload(deps, { ...ref2, parts: [] }))).toBe('UPLOAD_CLOSED');
  });

  it('otra docente no ve ni toca la subida (403) y un id ajeno a la clase es 404', async () => {
    const up = await createVideoUpload(deps, { ...base, actor: OWNER });
    const ref = { courseId: COURSE, lessonId: LESSON, uploadId: up.uploadId };
    expect(await codeOf(getVideoUpload(deps, { ...ref, actor: OTHER }))).toBe('FORBIDDEN');
    expect(await codeOf(cancelVideoUpload(deps, { ...ref, actor: OTHER }))).toBe('FORBIDDEN');
    expect(
      await codeOf(getVideoUpload(deps, { ...ref, uploadId: 'f'.repeat(32), actor: OWNER })),
    ).toBe('NOT_FOUND');
  });
});

describe('quitar video y estado por clase', () => {
  it('quitar el video vigente emite lesson.video.removed y encola sus objetos; sin video no hace nada', async () => {
    repo.lessons.get(LESSON)!.currentVideoId = 'e'.repeat(32);
    await removeLessonVideo(deps, {
      courseId: COURSE,
      lessonId: LESSON,
      actor: OWNER,
      requestId: 'r',
    });
    expect(repo.lessons.get(LESSON)?.currentVideoId).toBeNull();
    expect(repo.events.map((e) => e.type)).toEqual(['lesson.video.removed']);
    expect(kicks).toBe(1);
    await removeLessonVideo(deps, {
      courseId: COURSE,
      lessonId: LESSON,
      actor: OWNER,
      requestId: 'r',
    });
    expect(repo.events).toHaveLength(1);
    expect(
      await codeOf(
        removeLessonVideo(deps, {
          courseId: COURSE,
          lessonId: LESSON,
          actor: OTHER,
          requestId: 'r',
        }),
      ),
    ).toBe('FORBIDDEN');
  });

  it('lista el estado de cada clase del curso (dueña y Dirección)', async () => {
    const up = await createVideoUpload(deps, { ...base, actor: OWNER });
    const rows = await listCourseVideos(deps, { courseId: COURSE, actor: DIRECTOR });
    expect(rows).toEqual([
      {
        lessonId: LESSON,
        video: { status: 'none', durationSeconds: null, readyAt: null },
        pending: { uploadId: up.uploadId, status: 'uploading' },
        lastRejection: null,
      },
    ]);
    expect(await codeOf(listCourseVideos(deps, { courseId: COURSE, actor: OTHER }))).toBe(
      'FORBIDDEN',
    );
    expect(
      await codeOf(
        listCourseVideos(deps, { courseId: '44444444-4444-4444-8444-444444444444', actor: OWNER }),
      ),
    ).toBe('NOT_FOUND');
  });
});
