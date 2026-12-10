import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListMultipartUploadsCommand,
  ListObjectsV2Command,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type {
  PresignedPut,
  UploadedPart,
  VideoStorage,
} from '../../application/ports/video-storage.js';
import { videoPrefix } from '../../domain/lesson-video.js';
import type { S3Config } from '../config.js';

const clientConfig = (c: S3Config, endpoint: string | undefined): S3ClientConfig => ({
  region: c.region,
  forcePathStyle: c.forcePathStyle,
  ...(endpoint ? { endpoint } : {}),
  ...(c.credentials ? { credentials: c.credentials } : {}),
  // Los navegadores no envían el checksum CRC32 que el SDK añadiría a las URLs prefirmadas.
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
});

const statusOf = (err: unknown) =>
  (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
const nameOf = (err: unknown) => (err as { name?: string }).name;

/**
 * S3 (nube, rol de la tarea) o MinIO (local). Opera con `S3_ENDPOINT` y prefirma con `S3_PUBLIC_ENDPOINT`: la firma
 * incluye el host, y el navegador no ve el nombre interno `minio:9000`.
 */
export class S3VideoStorage implements VideoStorage {
  private readonly ops: S3Client;
  private readonly presigner: S3Client;
  private readonly bucket: string;

  constructor(config: S3Config) {
    this.bucket = config.bucket;
    this.ops = new S3Client(clientConfig(config, config.endpoint));
    this.presigner = new S3Client(clientConfig(config, config.publicEndpoint ?? config.endpoint));
  }

  async presignPut(key: string, contentType: string, expiresIn: number): Promise<PresignedPut> {
    const url = await getSignedUrl(
      this.presigner,
      new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType }),
      { expiresIn },
    );
    return { url, headers: { 'Content-Type': contentType } };
  }

  async createMultipart(key: string, contentType: string): Promise<string> {
    const r = await this.ops.send(
      new CreateMultipartUploadCommand({ Bucket: this.bucket, Key: key, ContentType: contentType }),
    );
    if (!r.UploadId) throw new Error('S3 no devolvió UploadId');
    return r.UploadId;
  }

  presignPart(
    key: string,
    uploadId: string,
    partNumber: number,
    expiresIn: number,
  ): Promise<string> {
    return getSignedUrl(
      this.presigner,
      new UploadPartCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
        PartNumber: partNumber,
      }),
      { expiresIn },
    );
  }

  async listParts(key: string, uploadId: string): Promise<UploadedPart[]> {
    const parts: UploadedPart[] = [];
    let marker: string | undefined;
    for (;;) {
      let r;
      try {
        r = await this.ops.send(
          new ListPartsCommand({
            Bucket: this.bucket,
            Key: key,
            UploadId: uploadId,
            ...(marker ? { PartNumberMarker: marker } : {}),
          }),
        );
      } catch (err) {
        if (nameOf(err) === 'NoSuchUpload' || statusOf(err) === 404) return [];
        throw err;
      }
      for (const p of r.Parts ?? []) {
        if (p.PartNumber && p.ETag) parts.push({ partNumber: p.PartNumber, etag: p.ETag });
      }
      if (!r.IsTruncated || !r.NextPartNumberMarker) return parts;
      marker = r.NextPartNumberMarker;
    }
  }

  async completeMultipart(key: string, uploadId: string, parts: UploadedPart[]): Promise<boolean> {
    try {
      await this.ops.send(
        new CompleteMultipartUploadCommand({
          Bucket: this.bucket,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: {
            Parts: parts.map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })),
          },
        }),
      );
      return true;
    } catch (err) {
      const name = nameOf(err) ?? '';
      if (['InvalidPart', 'InvalidPartOrder', 'EntityTooSmall', 'NoSuchUpload'].includes(name)) {
        return false;
      }
      if (statusOf(err) === 400 || statusOf(err) === 404) return false;
      throw err;
    }
  }

  async head(key: string): Promise<{ sizeBytes: number; contentType: string | undefined } | null> {
    try {
      const r = await this.ops.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { sizeBytes: Number(r.ContentLength ?? 0), contentType: r.ContentType };
    } catch (err) {
      if (statusOf(err) === 404 || nameOf(err) === 'NotFound') return null;
      throw err;
    }
  }

  /**
   * El SDK reintenta la petición, pero no un corte del socket mientras se lee el cuerpo (ECONNRESET): esa
   * lectura se repite aquí hasta 3 veces antes de fallar (y entonces el trabajo de validación reintenta).
   */
  async readRange(key: string, offset: number, length: number): Promise<Uint8Array> {
    for (let attempt = 1; ; attempt++) {
      try {
        const r = await this.ops.send(
          new GetObjectCommand({
            Bucket: this.bucket,
            Key: key,
            Range: `bytes=${offset}-${offset + length - 1}`,
          }),
        );
        if (!r.Body) return new Uint8Array(0);
        return await r.Body.transformToByteArray();
      } catch (err) {
        const code = (err as { code?: string }).code ?? '';
        const transient =
          ['ECONNRESET', 'EPIPE', 'ETIMEDOUT'].includes(code) || nameOf(err) === 'TimeoutError';
        if (!transient || attempt >= 3) throw err;
        await new Promise((r) => setTimeout(r, 100 * attempt));
      }
    }
  }

  async deleteVideo(videoId: string): Promise<void> {
    const Prefix = videoPrefix(videoId);
    const uploads = await this.ops.send(
      new ListMultipartUploadsCommand({ Bucket: this.bucket, Prefix }),
    );
    for (const u of uploads.Uploads ?? []) {
      if (!u.Key || !u.UploadId) continue;
      await this.ops
        .send(
          new AbortMultipartUploadCommand({
            Bucket: this.bucket,
            Key: u.Key,
            UploadId: u.UploadId,
          }),
        )
        .catch((err: unknown) => {
          if (nameOf(err) !== 'NoSuchUpload') throw err;
        });
    }
    const listed = await this.ops.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix }));
    const keys = (listed.Contents ?? []).flatMap((o) => (o.Key ? [{ Key: o.Key }] : []));
    if (keys.length > 0) {
      await this.ops.send(
        new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: keys, Quiet: true } }),
      );
    }
  }

  close(): void {
    this.ops.destroy();
    this.presigner.destroy();
  }
}
