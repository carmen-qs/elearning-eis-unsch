/**
 * Almacenamiento de objetos compatible con S3 (spec 015): S3 en la nube, MinIO en local. El contenido del video
 * nunca pasa por el servicio: el navegador sube con URLs prefirmadas.
 */
export interface PresignedPut {
  url: string;
  /** Cabeceras que el navegador debe enviar tal cual (forman parte de la firma). */
  headers: Record<string, string>;
}

export interface UploadedPart {
  partNumber: number;
  etag: string;
}

export interface VideoStorage {
  presignPut(key: string, contentType: string, expiresInSeconds: number): Promise<PresignedPut>;
  createMultipart(key: string, contentType: string): Promise<string>;
  presignPart(
    key: string,
    uploadId: string,
    partNumber: number,
    expiresInSeconds: number,
  ): Promise<string>;
  listParts(key: string, uploadId: string): Promise<UploadedPart[]>;
  /** `false` si faltan partes o un ETag no coincide (la docente debe reintentar). */
  completeMultipart(key: string, uploadId: string, parts: UploadedPart[]): Promise<boolean>;
  head(key: string): Promise<{ sizeBytes: number; contentType: string | undefined } | null>;
  readRange(key: string, offset: number, length: number): Promise<Uint8Array>;
  /** Aborta los multipart pendientes y borra todos los objetos `videos/{id}/…`. Idempotente. */
  deleteVideo(videoId: string): Promise<void>;
}
