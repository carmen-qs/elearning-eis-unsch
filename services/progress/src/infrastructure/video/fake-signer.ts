import type { SignedPlayback, VideoSigner } from '../../application/ports/index.js';

/** Firmante falso (pruebas y desarrollo): URL de ejemplo con vencimiento, sin red ni claves. */
export class FakeVideoSigner implements VideoSigner {
  async sign(videoUid: string, ttlSeconds: number, now: Date): Promise<SignedPlayback> {
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
    const token = `fake.${videoUid}.${Math.floor(expiresAt.getTime() / 1000)}`;
    return {
      url: `https://stream.fake.invalid/${token}/manifest/video.m3u8`,
      embedUrl: `https://stream.fake.invalid/${token}/iframe`,
      expiresAt,
    };
  }
}
