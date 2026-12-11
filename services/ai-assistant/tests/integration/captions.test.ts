import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import ffmpegPath from 'ffmpeg-static';
import request from 'supertest';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CATALOG_STREAM } from '../../src/infrastructure/redis/catalog-events-consumer.js';
import {
  RedisTranscriptionLock,
  RedisTranscriptionQuota,
} from '../../src/infrastructure/redis/transcription.js';
import { FfmpegAudioExtractor } from '../../src/infrastructure/media/ffmpeg-audio-extractor.js';
import { StorageCaptions } from '../../src/infrastructure/storage/storage-captions.js';
import { startHarness, type Harness } from './helpers/harness.js';

// Spec 015 (US3): subtítulos propios con MinIO, ffmpeg real y transcriptor falso.

const MINIO_IMAGE = 'bitnamilegacy/minio:2025.4.22';
const BUCKET = 'eis-videos-test';
const CREDS = { accessKeyId: 'minio-prueba', secretAccessKey: 'minio-prueba-secreta' };
const VIDEO = 'e'.repeat(32);

let minio: StartedTestContainer;
let endpoint: string;
let s3: S3Client;
let h: Harness;

/** 25 s de video H.264 + tono AAC (sin binarios en el repositorio). */
function makeVideo(seconds: number): Buffer {
  const dir = mkdtempSync(join(tmpdir(), 'eis-captions-'));
  const out = join(dir, 'v.mp4');
  execFileSync(ffmpegPath as unknown as string, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    `testsrc=duration=${seconds}:size=160x120:rate=10`,
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=440:duration=${seconds}`,
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-movflags',
    '+faststart',
    '-shortest',
    out,
  ]);
  const b = readFileSync(out);
  rmSync(dir, { recursive: true, force: true });
  return b;
}

beforeAll(async () => {
  minio = await new GenericContainer(MINIO_IMAGE)
    .withEnvironment({
      MINIO_ROOT_USER: CREDS.accessKeyId,
      MINIO_ROOT_PASSWORD: CREDS.secretAccessKey,
    })
    .withExposedPorts(9000)
    .withWaitStrategy(Wait.forHttp('/minio/health/ready', 9000))
    .start();
  endpoint = `http://${minio.getHost()}:${minio.getMappedPort(9000)}`;
  s3 = new S3Client({ region: 'us-east-1', endpoint, forcePathStyle: true, credentials: CREDS });
  await s3.send(new CreateBucketCommand({ Bucket: BUCKET }));
  await s3.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: `videos/${VIDEO}/video`,
      Body: makeVideo(25),
      ContentType: 'video/mp4',
    }),
  );
  h = await startHarness({
    CAPTIONS_PROVIDER: 'storage',
    TRANSCRIBER: 'fake',
    S3_BUCKET: BUCKET,
    S3_ENDPOINT: endpoint,
    S3_FORCE_PATH_STYLE: 'true',
    S3_ACCESS_KEY_ID: CREDS.accessKeyId,
    S3_SECRET_ACCESS_KEY: CREDS.secretAccessKey,
  });
}, 240_000);
afterAll(async () => {
  await h?.stop();
  s3?.destroy();
  await minio?.stop();
});
beforeEach(async () => h.reset());

describe('FfmpegAudioExtractor con MinIO', () => {
  it('25 s en partes de 10 s → 3 partes Opus con desfases 0/10/20 y < 25 MB', async () => {
    const store = new StorageCaptions({
      bucket: BUCKET,
      region: 'us-east-1',
      endpoint,
      forcePathStyle: true,
      credentials: CREDS,
    });
    const url = await store.sourceUrl(VIDEO, 300);
    const parts = [];
    for await (const p of new FfmpegAudioExtractor().extract(url, 10, 25)) parts.push(p);
    expect(parts.map((p) => [p.index, p.offsetSeconds, p.durationSeconds])).toEqual([
      [0, 0, 10],
      [1, 10, 10],
      [2, 20, 5],
    ]);
    for (const p of parts) {
      expect(p.mime).toBe('audio/ogg');
      expect(Buffer.from(p.bytes.subarray(0, 4)).toString()).toBe('OggS');
      expect(p.bytes.length).toBeGreaterThan(1_000);
      expect(p.bytes.length).toBeLessThan(25 * 1024 * 1024);
    }
    store.close();
  });

  it('un error de ffmpeg no revela la URL firmada', async () => {
    const consume = async () => {
      const it = new FfmpegAudioExtractor().extract(
        `${endpoint}/${BUCKET}/no-existe?X-Amz-Signature=secreta`,
        10,
        10,
      );
      for await (const p of it) expect(p).toBeUndefined();
    };
    const err = (await consume().catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(Error);
    expect(err.message).not.toContain('X-Amz-Signature');
  });
});

describe('cuota y candado en Redis', () => {
  it('topes por hora, por día y de solicitudes; `retryAt` en la hora o el día siguiente', async () => {
    const q = new RedisTranscriptionQuota(h.redis);
    const t = new Date('2026-12-10T10:20:00Z');
    expect(await q.reserve({ seconds: 7_000, requests: 1 }, t)).toEqual({ ok: true });
    expect(await q.reserve({ seconds: 300, requests: 1 }, t)).toEqual({
      ok: false,
      retryAt: new Date('2026-12-10T11:00:00Z'),
    });
    expect(await q.reserve({ seconds: 200, requests: 1 }, t)).toEqual({ ok: true }); // justo 7 200
    const small = new RedisTranscriptionQuota(h.redis, {
      secondsPerHour: 7_200,
      secondsPerDay: 28_800,
      requestsPerDay: 2,
    });
    expect(
      await small.reserve({ seconds: 10, requests: 1 }, new Date('2026-12-10T12:00:00Z')),
    ).toEqual({
      ok: false,
      retryAt: new Date('2026-12-11T00:00:00Z'),
    });
    const day = new RedisTranscriptionQuota(h.redis);
    for (const hour of [13, 14, 15]) {
      expect(
        await day.reserve({ seconds: 7_200, requests: 1 }, new Date(`2026-12-10T${hour}:00:00Z`)),
      ).toEqual({ ok: true });
    }
    expect(
      (await day.reserve({ seconds: 100, requests: 1 }, new Date('2026-12-10T16:00:00Z'))).ok,
    ).toBe(false);
    expect(await h.redis.ttl('ai:groq:audio:d:20261210')).toBeGreaterThan(90_000);
  });

  it('una sola instancia tiene el candado; solo su dueña lo suelta', async () => {
    const a = new RedisTranscriptionLock(h.redis);
    const token = await a.acquire();
    expect(token).toBeTruthy();
    expect(await a.acquire()).toBeNull();
    await a.release('otro');
    expect(await a.acquire()).toBeNull();
    expect(await a.renew(token!)).toBe(true);
    await a.release(token!);
    expect(await a.acquire()).toBeTruthy();
  });
});

describe('flujo: evento → transcripción → VTT y RAG → estado por HTTP', () => {
  const as = (t: { token: string }) => ({ Authorization: `Bearer ${t.token}` });
  const publish = (type: string, payload: object) =>
    h.redis.xadd(
      CATALOG_STREAM,
      '*',
      'type',
      type,
      'occurredAt',
      new Date().toISOString(),
      'payload',
      JSON.stringify(payload),
    );

  it('la docente dueña ve el estado; los subtítulos quedan junto al video y alimentan el asistente', async () => {
    const jobs = h.container.captions!;
    const courseId = randomUUID();
    const lessonId = randomUUID();
    const owner = await h.teacher();
    h.owners.set(courseId, owner.sub);
    await publish('lesson.video.ready', {
      lessonId,
      courseId,
      videoId: VIDEO,
      durationSeconds: 25,
      replacedVideoId: null,
    });
    await publish('course.published', { courseId }); // se ignora y se confirma
    expect(await jobs.consumer.runOnce()).toBe(2);
    expect(await jobs.consumer.runOnce()).toBe(0); // confirmados

    const pending = await request(h.app)
      .get(`/teacher/courses/${courseId}/captions`)
      .set(as(owner));
    expect(pending.status).toBe(200);
    expect(pending.body.lessons).toEqual([
      expect.objectContaining({ lessonId, status: 'pending', attempts: 0, lastError: null }),
    ]);

    expect(await jobs.transcribe.runOnce()).toBe('ready');
    const vtt = await (
      await s3.send(
        new GetObjectCommand({ Bucket: BUCKET, Key: `videos/${VIDEO}/captions.es.vtt` }),
      )
    ).Body!.transformToString();
    expect(vtt.startsWith('WEBVTT')).toBe(true);
    expect(vtt).toContain('clave primaria');
    const chunks = await h.db.$queryRawUnsafe<Array<{ n: bigint }>>(
      `SELECT count(*) AS n FROM ai.transcript_chunks WHERE lesson_id = '${lessonId}'::uuid`,
    );
    expect(Number(chunks[0]!.n)).toBeGreaterThan(0);

    const done = await request(h.app).get(`/teacher/courses/${courseId}/captions`).set(as(owner));
    expect(done.body.lessons[0]).toMatchObject({ status: 'ready', nextAttemptAt: null });
    expect(
      (
        await request(h.app)
          .get(`/teacher/courses/${courseId}/captions`)
          .set(as(await h.director()))
      ).status,
    ).toBe(200);
    const other = await request(h.app)
      .get(`/teacher/courses/${courseId}/captions`)
      .set(as(await h.teacher()));
    expect(other.status).toBe(403);
    expect(other.body.error.code).toBe('FORBIDDEN');
    expect(
      (
        await request(h.app)
          .get(`/teacher/courses/${courseId}/captions`)
          .set(as(await h.student()))
      ).status,
    ).toBe(403);
    // anónimo: sin sesión no hay estado ni reintento; un alumno tampoco puede reintentar
    expect((await request(h.app).get(`/teacher/courses/${courseId}/captions`)).status).toBe(401);
    const retryUrl = `/teacher/courses/${courseId}/lessons/${lessonId}/captions/retry`;
    expect((await request(h.app).post(retryUrl)).status).toBe(401);
    expect(
      (
        await request(h.app)
          .post(retryUrl)
          .set(as(await h.student()))
      ).status,
    ).toBe(403);

    const retry = await request(h.app)
      .post(`/teacher/courses/${courseId}/lessons/${lessonId}/captions/retry`)
      .set(as(owner));
    expect(retry.status).toBe(409);
    expect(retry.body.error).toMatchObject({ code: 'CAPTIONS_NOT_FAILED' });

    // quitar el video borra fragmentos, transcripción, fila y VTT
    await publish('lesson.video.removed', { lessonId, courseId, videoId: VIDEO });
    await jobs.consumer.runOnce();
    expect(
      (await request(h.app).get(`/teacher/courses/${courseId}/captions`).set(as(owner))).body
        .lessons,
    ).toEqual([]);
    const left = await h.db.$queryRawUnsafe<Array<{ n: bigint }>>(
      `SELECT count(*) AS n FROM ai.transcript_chunks WHERE lesson_id = '${lessonId}'::uuid`,
    );
    expect(Number(left[0]!.n)).toBe(0);
    await expect(
      s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: `videos/${VIDEO}/captions.es.vtt` })),
    ).rejects.toMatchObject({ name: 'NoSuchKey' });
  });

  it('spec 017: un video del borrador tiene VTT sin RAG; al aprobarse se ingiere sin volver a transcribir', async () => {
    const jobs = h.container.captions!;
    const courseId = randomUUID();
    const lessonId = randomUUID();
    const STAGED = 'f'.repeat(32);
    // Redis se vació entre pruebas: el consumidor recrea su grupo en el primer intento.
    await expect(jobs.consumer.runOnce()).rejects.toThrow(/NOGROUP/);
    await s3.send(
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: `videos/${STAGED}/video`,
        Body: makeVideo(25),
        ContentType: 'video/mp4',
      }),
    );
    await publish('lesson.video.staged', {
      lessonId,
      courseId,
      videoId: STAGED,
      durationSeconds: 25,
    });
    expect(await jobs.consumer.runOnce()).toBe(1);
    expect(await jobs.transcribe.runOnce()).toBe('ready');
    const vtt = await (
      await s3.send(
        new GetObjectCommand({ Bucket: BUCKET, Key: `videos/${STAGED}/captions.es.vtt` }),
      )
    ).Body!.transformToString();
    expect(vtt.startsWith('WEBVTT')).toBe(true);
    const count = async () =>
      Number(
        (
          await h.db.$queryRawUnsafe<Array<{ n: bigint }>>(
            `SELECT count(*) AS n FROM ai.transcript_chunks WHERE lesson_id = '${lessonId}'::uuid`,
          )
        )[0]!.n,
      );
    expect(await count()).toBe(0);
    expect(
      await h.db.$queryRawUnsafe(
        `SELECT 1 FROM ai.lesson_captions WHERE lesson_id = '${lessonId}'::uuid`,
      ),
    ).toEqual([]);

    // Aprobado: `ready` del mismo video. El VTT ya existe: solo se ingiere el RAG.
    // Sin el video original, volver a transcribir fallaría: prueba que se reutiliza el VTT.
    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: `videos/${STAGED}/video` }));
    await publish('lesson.video.ready', {
      lessonId,
      courseId,
      videoId: STAGED,
      durationSeconds: 25,
      replacedVideoId: null,
    });
    expect(await jobs.consumer.runOnce()).toBe(1);
    expect(await jobs.transcribe.runOnce()).toBe('ready');
    expect(await count()).toBeGreaterThan(0);
    expect(await h.db.$queryRawUnsafe(`SELECT 1 FROM ai.staged_captions`)).toEqual([]);
  });

  it('un mensaje que falla no frena a los demás del lote; los de clases demo se confirman', async () => {
    const jobs = h.container.captions!;
    const courseId = randomUUID();
    const lessonId = randomUUID();
    // Redis se vació entre pruebas (como tras un reinicio sin persistencia): el consumidor recrea su grupo
    await expect(jobs.consumer.runOnce()).rejects.toThrow(/NOGROUP/);
    await publish('lesson.video.removed', {
      lessonId: randomUUID(),
      courseId,
      videoId: 'demo0a1b0001x',
    });
    await publish('lesson.video.ready', {
      lessonId,
      courseId,
      videoId: VIDEO,
      durationSeconds: 25,
      replacedVideoId: null,
    });
    expect(await jobs.consumer.runOnce()).toBe(2);
    const rows = await h.db.$queryRawUnsafe<Array<{ status: string }>>(
      `SELECT status::text FROM ai.lesson_captions WHERE lesson_id = '${lessonId}'::uuid`,
    );
    expect(rows).toEqual([{ status: 'pending' }]);
    const pending = (await h.redis.xpending(CATALOG_STREAM, 'ai-assistant')) as [
      number,
      ...unknown[],
    ];
    expect(pending[0]).toBe(0);
  });

  it('reintento manual desde `failed` → 202; el webhook de Stream no existe con subtítulos propios', async () => {
    const courseId = randomUUID();
    const lessonId = randomUUID();
    await h.db.$executeRawUnsafe(
      `INSERT INTO ai.lesson_captions (lesson_id, course_id, video_id, status, attempts, duration_seconds, last_error)
       VALUES ('${lessonId}', '${courseId}', '${VIDEO}', 'failed', 6, 25, 'HTTP 503: caído')`,
    );
    const r = await request(h.app)
      .post(`/teacher/courses/${courseId}/lessons/${lessonId}/captions/retry`)
      .set(as(await h.director()));
    expect(r.status).toBe(202);
    expect(r.body).toEqual({ status: 'pending' });
    const row = await h.db.$queryRawUnsafe<Array<{ status: string; attempts: number }>>(
      `SELECT status::text, attempts FROM ai.lesson_captions WHERE lesson_id = '${lessonId}'::uuid`,
    );
    expect(row[0]).toEqual({ status: 'pending', attempts: 0 });
    expect(
      (
        await request(h.app)
          .post(`/teacher/courses/${courseId}/lessons/${randomUUID()}/captions/retry`)
          .set(as(await h.director()))
      ).status,
    ).toBe(404);
    expect(
      (await request(h.app).post('/ai/webhooks/stream').send({ uid: 'abc12345' })).status,
    ).toBe(404);
  });
});
