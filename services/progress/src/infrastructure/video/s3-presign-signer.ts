import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { SignedPlayback, VideoSigner } from '../../application/ports/index.js';
import type { S3Config } from '../config.js';
import { videoKeys } from './keys.js';

/**
 * Desarrollo local (MinIO): GET prefirmado con el endpoint público, porque la firma incluye el host que verá el
 * navegador. Sin red al firmar.
 */
export class S3PresignVideoSigner implements VideoSigner {
  private readonly client: S3Client;

  constructor(private readonly config: S3Config) {
    const endpoint = config.publicEndpoint ?? config.endpoint;
    this.client = new S3Client({
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      ...(endpoint ? { endpoint } : {}),
      ...(config.credentials ? { credentials: config.credentials } : {}),
    });
  }

  async sign(videoUid: string, ttlSeconds: number, now: Date): Promise<SignedPlayback> {
    const keys = videoKeys(videoUid);
    const signOne = (Key: string) =>
      getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.config.bucket, Key }), {
        expiresIn: ttlSeconds,
        signingDate: now,
      });
    return {
      kind: 'file',
      url: await signOne(keys.video),
      captionsUrl: await signOne(keys.captions),
      embedUrl: null,
      expiresAt: new Date(now.getTime() + ttlSeconds * 1000),
    };
  }

  close(): void {
    this.client.destroy();
  }
}
