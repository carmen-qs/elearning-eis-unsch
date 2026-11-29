import { SignJWT, exportJWK, importPKCS8, importSPKI, type CryptoKey, type KeyObject } from 'jose';
import type { AccessClaims, Jwks, TokenService } from '../../application/ports/token-service.js';
import { ACCESS_TTL_SECONDS } from '../../domain/session.js';

export const JWT_ISSUER = 'eis-unsch-auth';
export const JWT_AUDIENCE = 'eis-unsch';

export interface JoseKeyConfig {
  privateKey: string;
  publicKey: string;
  keyId: string;
  /** Clave pública anterior: sigue en el JWKS para que los tokens vigentes se verifiquen. */
  previous?: { publicKey: string; keyId: string };
}

/** JWT de acceso RS256 (research R-02). La clave privada llega por variable de entorno. */
export class JoseTokenService implements TokenService {
  private constructor(
    private readonly privateKey: CryptoKey | KeyObject | Uint8Array,
    private readonly publicJwks: Array<Record<string, unknown>>,
    private readonly keyId: string,
  ) {}

  static async create(cfg: JoseKeyConfig): Promise<JoseTokenService> {
    const privateKey = await importPKCS8(cfg.privateKey, 'RS256');
    const publicKey = await importSPKI(cfg.publicKey, 'RS256', { extractable: true });
    const toJwk = async (key: KeyObject | CryptoKey, kid: string) => ({
      ...(await exportJWK(key)),
      kid,
      alg: 'RS256',
      use: 'sig',
    });
    const jwks = [await toJwk(publicKey, cfg.keyId)];
    if (cfg.previous) {
      const previous = await importSPKI(cfg.previous.publicKey, 'RS256', { extractable: true });
      jwks.push(await toJwk(previous, cfg.previous.keyId));
    }
    return new JoseTokenService(privateKey, jwks, cfg.keyId);
  }

  async signAccess(claims: AccessClaims) {
    const iat = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({
      sid: claims.sid,
      role: claims.role,
      ev: claims.ev,
      name: claims.name,
    })
      .setProtectedHeader({ alg: 'RS256', kid: this.keyId })
      .setSubject(claims.sub)
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE)
      .setIssuedAt(iat)
      .setExpirationTime(iat + ACCESS_TTL_SECONDS)
      .sign(this.privateKey);
    return { token, expiresIn: ACCESS_TTL_SECONDS };
  }

  async jwks(): Promise<Jwks> {
    return { keys: this.publicJwks };
  }
}
