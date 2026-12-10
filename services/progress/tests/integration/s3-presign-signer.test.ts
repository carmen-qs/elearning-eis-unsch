import { request as httpRequest } from 'node:http';
import { CreateBucketCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { S3Config } from '../../src/infrastructure/config.js';
import { S3PresignVideoSigner } from '../../src/infrastructure/video/s3-presign-signer.js';

// Misma imagen que infra/docker-compose.yml.
const MINIO_IMAGE = 'bitnamilegacy/minio:2025.4.22';
const BUCKET = 'eis-videos-test';
const VIDEO = 'b'.repeat(32);

/** GET sin conexiones reutilizadas (MinIO cierra los sockets ociosos). */
const get = (url: string, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = httpRequest(url, { method: 'GET', headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () =>
        resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString() }),
      );
    });
    req.on('error', reject);
    req.end();
  });

let container: StartedTestContainer;
let config: S3Config;

beforeAll(async () => {
  container = await new GenericContainer(MINIO_IMAGE)
    .withEnvironment({
      MINIO_ROOT_USER: 'minio-prueba',
      MINIO_ROOT_PASSWORD: 'minio-prueba-secreta',
    })
    .withExposedPorts(9000)
    .withWaitStrategy(Wait.forHttp('/minio/health/ready', 9000))
    .start();
  const endpoint = `http://${container.getHost()}:${container.getMappedPort(9000)}`;
  config = {
    bucket: BUCKET,
    region: 'us-east-1',
    endpoint,
    publicEndpoint: endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId: 'minio-prueba', secretAccessKey: 'minio-prueba-secreta' },
  };
  const s3 = new S3Client({ ...config, endpoint, credentials: config.credentials! });
  await s3.send(new CreateBucketCommand({ Bucket: BUCKET }));
  await s3.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: `videos/${VIDEO}/video`,
      Body: '0123456789',
      ContentType: 'video/mp4',
    }),
  );
  await s3.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: `videos/${VIDEO}/captions.es.vtt`,
      Body: 'WEBVTT\n',
      ContentType: 'text/vtt',
    }),
  );
  s3.destroy();
}, 120_000);
afterAll(async () => container?.stop());

describe('S3PresignVideoSigner con MinIO', () => {
  it('GET firmado → 200, con Range → 206; subtítulos firmados; sin firma → 403', async () => {
    const signer = new S3PresignVideoSigner(config);
    const r = await signer.sign(VIDEO, 900, new Date());
    expect(r.kind).toBe('file');
    expect(r.embedUrl).toBeNull();
    expect(await get(r.url)).toMatchObject({ status: 200, body: '0123456789' });
    expect(await get(r.url, { Range: 'bytes=2-4' })).toMatchObject({ status: 206, body: '234' });
    expect(await get(r.captionsUrl!)).toMatchObject({ status: 200, body: 'WEBVTT\n' });
    expect((await get(`${config.endpoint}/${BUCKET}/videos/${VIDEO}/video`)).status).toBe(403);
    signer.close();
  });

  it('tras vencer, la URL ya no sirve (403)', async () => {
    const signer = new S3PresignVideoSigner(config);
    const r = await signer.sign(VIDEO, 1, new Date());
    await new Promise((res) => setTimeout(res, 2_100));
    expect((await get(r.url)).status).toBe(403);
    signer.close();
  });
});
