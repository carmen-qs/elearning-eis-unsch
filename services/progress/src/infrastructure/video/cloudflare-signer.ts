import { SignJWT, importPKCS8, type CryptoKey, type KeyObject } from 'jose';
import type { SignedPlayback, VideoSigner } from '../../application/ports/index.js';

export interface CloudflareStreamOptions {
  /** Código del cliente: `customer-<código>.cloudflarestream.com`. */
  customerCode: string;
  /** Id de la llave de firma creada en Cloudflare Stream. */
  keyId: string;
  /** Llave privada RSA en PEM, o el PEM codificado en base64 (como la entrega Cloudflare). */
  privateKey: string;
}

const pemOf = (v: string) =>
  v.includes('-----BEGIN') ? v.replace(/\\n/g, '\n') : Buffer.from(v, 'base64').toString('utf8');

/**
 * Firma localmente un JWT RS256 de Cloudflare Stream (URLs firmadas): el token sustituye al UID del
 * video en la URL. No hace llamadas de red; la llave viene de variables de entorno.
 */
export class CloudflareStreamSigner implements VideoSigner {
  private key: Promise<CryptoKey | KeyObject> | undefined;

  constructor(private readonly o: CloudflareStreamOptions) {}

  private importKey() {
    this.key ??= importPKCS8(pemOf(this.o.privateKey), 'RS256');
    return this.key;
  }

  async sign(videoUid: string, ttlSeconds: number, now: Date): Promise<SignedPlayback> {
    const iat = Math.floor(now.getTime() / 1000);
    const exp = iat + ttlSeconds;
    const token = await new SignJWT({ sub: videoUid, kid: this.o.keyId })
      .setProtectedHeader({ alg: 'RS256', kid: this.o.keyId })
      .setNotBefore(iat - 30)
      .setExpirationTime(exp)
      .sign(await this.importKey());
    const base = `https://customer-${this.o.customerCode}.cloudflarestream.com/${token}`;
    return {
      kind: 'stream',
      url: `${base}/manifest/video.m3u8`,
      embedUrl: `${base}/iframe`,
      captionsUrl: null,
      expiresAt: new Date(exp * 1000),
    };
  }
}
