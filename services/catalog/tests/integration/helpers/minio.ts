import { execFileSync } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import ffmpegPath from 'ffmpeg-static';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import type { S3Config } from '../../../src/infrastructure/config.js';

// Misma imagen que infra/docker-compose.yml (MinIO RELEASE.2025-04-22 compilado por Bitnami).
export const MINIO_IMAGE = 'bitnamilegacy/minio:2025.4.22';
const USER = 'minio-prueba';
const PASSWORD = 'minio-prueba-secreta';

export interface StartedMinio {
  container: StartedTestContainer;
  endpoint: string;
  config: S3Config;
  /** Variables de entorno para `loadConfig` del servicio. */
  env: Record<string, string>;
  stop(): Promise<void>;
}

/** MinIO real con un bucket privado (el mismo motor que el docker compose local). */
export async function startMinio(bucket = 'eis-videos-test'): Promise<StartedMinio> {
  const container = await new GenericContainer(MINIO_IMAGE)
    .withEnvironment({ MINIO_ROOT_USER: USER, MINIO_ROOT_PASSWORD: PASSWORD })
    .withExposedPorts(9000)
    .withWaitStrategy(Wait.forHttp('/minio/health/ready', 9000))
    .start();
  const endpoint = `http://${container.getHost()}:${container.getMappedPort(9000)}`;
  const config: S3Config = {
    bucket,
    region: 'us-east-1',
    endpoint,
    publicEndpoint: endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId: USER, secretAccessKey: PASSWORD },
  };
  const client = new S3Client({
    region: config.region,
    endpoint,
    forcePathStyle: true,
    credentials: config.credentials!,
  });
  await client.send(new CreateBucketCommand({ Bucket: bucket }));
  client.destroy();
  return {
    container,
    endpoint,
    config,
    env: {
      VIDEO_STORAGE: 's3',
      S3_BUCKET: bucket,
      S3_ENDPOINT: endpoint,
      S3_PUBLIC_ENDPOINT: endpoint,
      S3_FORCE_PATH_STYLE: 'true',
      S3_ACCESS_KEY_ID: USER,
      S3_SECRET_ACCESS_KEY: PASSWORD,
    },
    stop: async () => {
      await container.stop().catch(() => undefined);
    },
  };
}

export type TestVideoKind = 'h264' | 'vp9' | 'h265';

/** Video de prueba generado con ffmpeg-static (sin binarios en el repositorio): barras de color y un tono. */
export function makeVideo(kind: TestVideoKind, seconds = 20): Buffer {
  const dir = mkdtempSync(join(tmpdir(), 'eis-video-'));
  const out = join(dir, kind === 'vp9' ? 'v.webm' : 'v.mp4');
  const codec =
    kind === 'h264'
      ? [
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
        ]
      : kind === 'h265'
        ? ['-c:v', 'libx265', '-preset', 'ultrafast', '-c:a', 'aac', '-tag:v', 'hvc1']
        : [
            '-c:v',
            'libvpx-vp9',
            '-deadline',
            'realtime',
            '-cpu-used',
            '8',
            '-b:v',
            '200k',
            '-c:a',
            'libopus',
          ];
  try {
    execFileSync(
      ffmpegPath as unknown as string,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        `testsrc=duration=${seconds}:size=320x240:rate=15`,
        '-f',
        'lavfi',
        '-i',
        `sine=frequency=440:duration=${seconds}`,
        ...codec,
        '-shortest',
        out,
      ],
      { stdio: 'pipe' },
    );
    return readFileSync(out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * PUT como lo haría el navegador, sin reutilizar conexiones: MinIO cierra el socket tras rechazar un cuerpo (403 por
 * URL vencida) y un pool de `fetch` podría reutilizarlo.
 */
export function httpPut(
  url: string,
  body: Buffer | string,
  headers: Record<string, string> = {},
): Promise<{ status: number; etag: string | null }> {
  const u = new URL(url);
  const data = typeof body === 'string' ? Buffer.from(body) : body;
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      u,
      {
        method: 'PUT',
        agent: false,
        headers: { ...headers, 'Content-Length': String(data.length) },
      },
      (res) => {
        res.resume();
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            etag: (res.headers['etag'] as string | undefined) ?? null,
          }),
        );
      },
    );
    req.on('error', reject);
    req.end(data);
  });
}
