import { createPrivateKey, type KeyObject } from 'node:crypto';
import { getSignedUrl } from '@aws-sdk/cloudfront-signer';
import type { SignedPlayback, VideoSigner } from '../../application/ports/index.js';
import { videoKeys } from './keys.js';

export interface CloudFrontOptions {
  /** Dominio de la distribución (`dxxxx.cloudfront.net` o uno propio). */
  domain: string;
  /** Id de la llave pública del key group. */
  keyPairId: string;
  /** Llave privada RSA en PEM (viene de SSM; nunca del repositorio ni de los registros). */
  privateKey: string;
}

/**
 * Firma localmente URLs de CloudFront con política _canned_ (FR-012): el video y sus subtítulos vencen a la vez.
 * Sin red. La llave se valida una vez; un error nunca incluye la llave.
 */
export class CloudFrontVideoSigner implements VideoSigner {
  private key: KeyObject | undefined;

  constructor(private readonly o: CloudFrontOptions) {}

  private pem(): string {
    if (!this.key) {
      try {
        this.key = createPrivateKey(this.o.privateKey.replace(/\\n/g, '\n'));
      } catch {
        throw new Error('La llave privada de CloudFront no es válida');
      }
    }
    return this.key.export({ type: 'pkcs1', format: 'pem' }).toString();
  }

  async sign(videoUid: string, ttlSeconds: number, now: Date): Promise<SignedPlayback> {
    const keys = videoKeys(videoUid);
    const exp = Math.floor(now.getTime() / 1000) + ttlSeconds;
    const expiresAt = new Date(exp * 1000);
    const privateKey = this.pem();
    const signOne = (key: string) =>
      getSignedUrl({
        url: `https://${this.o.domain}/${key}`,
        keyPairId: this.o.keyPairId,
        privateKey,
        dateLessThan: expiresAt,
      });
    return {
      kind: 'file',
      url: signOne(keys.video),
      captionsUrl: signOne(keys.captions),
      embedUrl: null,
      expiresAt,
    };
  }
}
