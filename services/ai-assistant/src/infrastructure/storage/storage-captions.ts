import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { CaptionsClient, CaptionsStore } from '../../application/ports/index.js';

export interface StorageCaptionsConfig {
  bucket: string;
  region: string;
  endpoint: string | undefined;
  forcePathStyle: boolean;
  credentials: { accessKeyId: string; secretAccessKey: string } | undefined;
}

const VIDEO_ID = /^[0-9a-f]{32}$/;
const keysOf = (videoId: string) => {
  if (!VIDEO_ID.test(videoId)) throw new Error('Id de video inválido');
  return { video: `videos/${videoId}/video`, captions: `videos/${videoId}/captions.es.vtt` };
};
const nameOf = (err: unknown) => (err as { name?: string }).name;

/**
 * Subtítulos junto al video en el bucket (spec 015): `CaptionsStore` para el trabajo de transcripción y
 * `CaptionsClient` para la ingesta del RAG. La URL de origen para ffmpeg usa el endpoint interno.
 */
export class StorageCaptions implements CaptionsStore, CaptionsClient {
  private readonly s3: S3Client;

  constructor(private readonly c: StorageCaptionsConfig) {
    this.s3 = new S3Client({
      region: c.region,
      forcePathStyle: c.forcePathStyle,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      ...(c.endpoint ? { endpoint: c.endpoint } : {}),
      ...(c.credentials ? { credentials: c.credentials } : {}),
    });
  }

  async put(videoId: string, vtt: string): Promise<void> {
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.c.bucket,
        Key: keysOf(videoId).captions,
        Body: vtt,
        ContentType: 'text/vtt; charset=utf-8',
        CacheControl: 'private, max-age=300',
      }),
    );
  }

  async has(videoId: string): Promise<boolean> {
    try {
      await this.s3.send(
        new HeadObjectCommand({ Bucket: this.c.bucket, Key: keysOf(videoId).captions }),
      );
      return true;
    } catch (err) {
      if (nameOf(err) === 'NoSuchKey' || nameOf(err) === 'NotFound') return false;
      throw err;
    }
  }

  async remove(videoId: string): Promise<void> {
    await this.s3.send(
      new DeleteObjectCommand({ Bucket: this.c.bucket, Key: keysOf(videoId).captions }),
    );
  }

  sourceUrl(videoId: string, ttlSeconds: number): Promise<string> {
    return getSignedUrl(
      this.s3,
      new GetObjectCommand({ Bucket: this.c.bucket, Key: keysOf(videoId).video }),
      { expiresIn: ttlSeconds },
    );
  }

  async fetchVtt(videoId: string): Promise<string | null> {
    try {
      const r = await this.s3.send(
        new GetObjectCommand({ Bucket: this.c.bucket, Key: keysOf(videoId).captions }),
      );
      const text = (await r.Body?.transformToString('utf-8')) ?? '';
      return text.trim() === '' ? null : text;
    } catch (err) {
      if (nameOf(err) === 'NoSuchKey' || nameOf(err) === 'NotFound') return null;
      throw err;
    }
  }

  close(): void {
    this.s3.destroy();
  }
}
