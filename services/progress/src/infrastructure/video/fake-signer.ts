import type { SignedPlayback, VideoSigner } from '../../application/ports/index.js';

/** Firmante falso (pruebas y desarrollo): URLs de archivo de ejemplo con vencimiento, sin red ni claves. */
export class FakeVideoSigner implements VideoSigner {
  async sign(videoUid: string, ttlSeconds: number, now: Date): Promise<SignedPlayback> {
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
    const q = `?Expires=${Math.floor(expiresAt.getTime() / 1000)}&Signature=fake`;
    return {
      kind: 'file',
      url: `https://video.fake.invalid/videos/${videoUid}/video${q}`,
      captionsUrl: `https://video.fake.invalid/videos/${videoUid}/captions.es.vtt${q}`,
      embedUrl: null,
      expiresAt,
    };
  }
}
