import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { S3VideoStorage } from '../../src/infrastructure/storage/s3-video-storage.js';
import { MediaInfoProbe } from '../../src/infrastructure/media/mediainfo-probe.js';
import { MIN_PART_BYTES, assessProbe, videoObjectKey } from '../../src/domain/lesson-video.js';
import {
  httpPut,
  makeVideo,
  startMinio,
  waitForMinio,
  withMinioRetry,
  type StartedMinio,
} from './helpers/minio.js';

// Spec 015 (T015, T016): el adaptador contra MinIO real y el sondeo leyendo por rangos.
let minio: StartedMinio;
let storage: S3VideoStorage;
beforeAll(async () => {
  minio = await startMinio();
  storage = new S3VideoStorage(minio.config);
});
afterAll(async () => {
  storage?.close();
  await minio?.stop();
});
// En CI, codificar los videos de prueba compite por la CPU con MinIO: se espera a que responda antes de cada prueba.
beforeEach(() => waitForMinio(minio.endpoint));

/** Llamada al almacenamiento con reintento acotado ante cortes de conexión (nunca ante respuestas HTTP). */
const net = <T>(fn: () => Promise<T>) => withMinioRetry(minio.endpoint, fn);
const sizeOf = async (key: string) => (await net(() => storage.head(key)))!.sizeBytes;
const rangeOf = (key: string) => (o: number, l: number) => net(() => storage.readRange(key, o, l));

const id = (n: number) => n.toString(16).padStart(32, '0');

describe('S3VideoStorage (MinIO)', () => {
  it('PUT prefirmado con su Content-Type; HEAD, rango y GET sin firma prohibido', async () => {
    const key = videoObjectKey(id(1));
    const put = await storage.presignPut(key, 'video/mp4', 60);
    expect(put.url).toContain('X-Amz-Signature=');
    const body = Buffer.from('0123456789abcdef');
    const r = await httpPut(put.url, body, put.headers);
    expect(r.status).toBe(200);
    expect(await storage.head(key)).toEqual({ sizeBytes: 16, contentType: 'video/mp4' });
    expect(Buffer.from(await storage.readRange(key, 4, 6)).toString()).toBe('456789');
    // El bucket es privado: sin firma, 403 (FR-010)
    const anon = await fetch(`${minio.endpoint}/${minio.config.bucket}/${key}`);
    expect(anon.status).toBe(403);
    expect(await storage.head(videoObjectKey(id(999)))).toBeNull();
  });

  it('una URL vencida ya no sirve', async () => {
    const put = await storage.presignPut(videoObjectKey(id(2)), 'video/mp4', 1);
    await new Promise((res) => setTimeout(res, 2_100));
    const r = await httpPut(put.url, 'x', put.headers);
    expect(r.status).toBe(403);
  });

  it('multipart: partes prefirmadas, ListParts para reanudar, ETag inválido rechazado y completar', async () => {
    const key = videoObjectKey(id(3));
    const uploadId = await storage.createMultipart(key, 'video/webm');
    const part1 = Buffer.alloc(MIN_PART_BYTES, 1);
    const part2 = Buffer.from('fin');
    const etags: string[] = [];
    for (const [n, body] of [
      [1, part1],
      [2, part2],
    ] as const) {
      const url = await storage.presignPart(key, uploadId, n, 60);
      const r = await httpPut(url, body);
      expect(r.status).toBe(200);
      etags.push(r.etag!);
    }
    expect(await storage.listParts(key, uploadId)).toEqual([
      { partNumber: 1, etag: etags[0] },
      { partNumber: 2, etag: etags[1] },
    ]);
    expect(
      await storage.completeMultipart(key, uploadId, [
        { partNumber: 1, etag: etags[0]! },
        { partNumber: 2, etag: '"no-es"' },
      ]),
    ).toBe(false);
    expect(
      await storage.completeMultipart(key, uploadId, [
        { partNumber: 1, etag: etags[0]! },
        { partNumber: 2, etag: etags[1]! },
      ]),
    ).toBe(true);
    expect((await storage.head(key))?.sizeBytes).toBe(MIN_PART_BYTES + 3);
  });

  it('deleteVideo aborta multipart pendientes y borra los objetos del prefijo (idempotente)', async () => {
    const vid = id(4);
    const key = videoObjectKey(vid);
    const put = await storage.presignPut(key, 'video/mp4', 60);
    await httpPut(put.url, 'video', put.headers);
    const pending = await storage.createMultipart(`videos/${vid}/otro`, 'video/mp4');
    await storage.deleteVideo(vid);
    expect(await storage.head(key)).toBeNull();
    expect(await storage.listParts(`videos/${vid}/otro`, pending)).toEqual([]);
    await expect(storage.deleteVideo(vid)).resolves.toBeUndefined();
  });
});

describe('MediaInfoProbe leyendo por rangos desde MinIO', () => {
  const probe = new MediaInfoProbe();
  afterAll(() => probe.close());

  async function upload(n: number, body: Buffer, contentType: string) {
    const key = videoObjectKey(id(n));
    const put = await storage.presignPut(key, contentType, 60);
    expect((await httpPut(put.url, body, put.headers)).status).toBe(200);
    return key;
  }

  it.each([
    ['h264', 'video/mp4', 'MPEG-4', 'AVC', 'AAC'],
    ['vp9', 'video/webm', 'WebM', 'VP9', 'Opus'],
  ] as const)(
    '%s de 20 s: contenedor, códecs y duración ±0,5 s',
    async (kind, type, container, video, audio) => {
      const key = await upload(kind === 'h264' ? 10 : 11, makeVideo(kind), type);
      let read = 0;
      const read$ = rangeOf(key);
      const r = await probe.probe(await sizeOf(key), async (o, l) => {
        read += l;
        return read$(o, l);
      });
      expect(r).toMatchObject({ container, videoCodec: video, audioCodec: audio });
      expect(Math.abs((r.durationSeconds ?? 0) - 20)).toBeLessThanOrEqual(0.5);
      expect(assessProbe(r, type, 3600).ok).toBe(true);
      expect(read).toBeLessThanOrEqual(32 * 1024 * 1024);
    },
  );

  it('H.265 se detecta (y el dominio lo rechaza); basura no es un video', async () => {
    const key = await upload(12, makeVideo('h265', 5), 'video/mp4');
    const r = await probe.probe(await sizeOf(key), rangeOf(key));
    expect(r.videoCodec).toBe('HEVC');
    expect(assessProbe(r, 'video/mp4', 3600).ok).toBe(false);

    const junk = await upload(13, Buffer.alloc(200_000, 7), 'video/mp4');
    const j = await probe.probe(200_000, rangeOf(junk));
    expect(j.videoCodec).toBeNull();
  });

  it('respeta el tope de lectura (un archivo enorme sin índice no se descarga entero)', async () => {
    const small = new MediaInfoProbe(1024);
    const key = await upload(14, makeVideo('h264', 3), 'video/mp4');
    const r = await small.probe(await sizeOf(key), rangeOf(key));
    expect(r.durationSeconds).toBeNull();
    small.close();
  });
});
