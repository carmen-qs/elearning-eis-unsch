import { errors, jwtVerify, type JWTVerifyGetKey, createRemoteJWKSet } from 'jose';
import type { Request, RequestHandler } from 'express';
import { AppError } from './app-error.js';

/** Claves de Redis de sesiones (contracts/redis-and-events.md). `{uid}` es un hash tag de Redis Cluster. */
export const sessionsKey = (uid: string) => `auth:sessions:{${uid}}`;
export const sessionKey = (uid: string, sid: string) => `auth:session:{${uid}}:${sid}`;
/** Marca (1 día) que deja el login que expulsa una sesión por el límite de 2. */
export const evictedKey = (uid: string, sid: string) => `auth:evicted:{${uid}}:${sid}`;

export type AuthRole = 'student' | 'teacher' | 'director';

/** Datos del token expuestos en `res.locals.auth`. */
export interface AuthContext {
  sub: string;
  sid: string;
  role: AuthRole;
  /** Correo verificado. */
  ev: boolean;
  /**
   * Nombre de la cuenta (claim `name`). Opcional: los tokens emitidos antes de introducirlo no lo
   * traen; los servicios que lo necesitan deben tratar su ausencia (p. ej. 401 TOKEN_OUTDATED).
   */
  name?: string;
}

export interface SessionRedis {
  exists(key: string): Promise<number>;
}

export interface AuthGuardOptions {
  keys: JWTVerifyGetKey;
  redis: SessionRedis;
  issuer?: string;
  audience?: string;
  /** Tiempo máximo de espera a Redis antes de responder 503. */
  redisTimeoutMs?: number;
  /** Rutas públicas exentas. Por defecto solo `/health`. */
  skip?: (req: Request) => boolean;
}

const ROLES: readonly string[] = ['student', 'teacher', 'director'];

/** JWKS remoto con caché de 10 min, para los servicios que no son `auth`. */
export function remoteJwks(url: string): JWTVerifyGetKey {
  return createRemoteJWKSet(new URL(url), { cacheMaxAge: 600_000 });
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Redis no respondió a tiempo')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * ADR-013: valida firma, emisor, audiencia y vigencia con JWKS y comprueba en Redis que la sesión
 * siga viva. Si Redis no está disponible rechaza la petición (503) en lugar de aceptar el token.
 */
export function createAuthGuard(opts: AuthGuardOptions): RequestHandler {
  const issuer = opts.issuer ?? 'eis-unsch-auth';
  const audience = opts.audience ?? 'eis-unsch';
  const timeoutMs = opts.redisTimeoutMs ?? 1500;
  const skip = opts.skip ?? ((req: Request) => req.path === '/health');

  return async (req, res, next) => {
    if (skip(req)) return next();

    // RFC 7235: el esquema de autenticación no distingue mayúsculas.
    const match = /^bearer +(\S+)$/i.exec(req.headers.authorization ?? '');
    if (!match) {
      return next(new AppError('Debes iniciar sesión', 401, 'UNAUTHORIZED'));
    }
    const bearer = match[1] as string;

    let ctx: AuthContext;
    try {
      const { payload } = await jwtVerify(bearer, opts.keys, {
        issuer,
        audience,
        algorithms: ['RS256'],
      });
      const { sub, sid, role, ev, name } = payload as Record<string, unknown>;
      if (
        typeof sub !== 'string' ||
        typeof sid !== 'string' ||
        typeof role !== 'string' ||
        !ROLES.includes(role) ||
        typeof ev !== 'boolean' ||
        (name !== undefined && typeof name !== 'string')
      ) {
        throw new Error('claims inválidos');
      }
      ctx = { sub, sid, role: role as AuthRole, ev, ...(name === undefined ? {} : { name }) };
    } catch (err) {
      if (err instanceof errors.JWTExpired) {
        return next(
          new AppError(
            'Tu sesión venció. Renueva el acceso o inicia sesión de nuevo.',
            401,
            'TOKEN_EXPIRED',
          ),
        );
      }
      return next(new AppError('El token de acceso no es válido', 401, 'TOKEN_INVALID'));
    }

    const redisUnavailable = () => {
      res.setHeader('Retry-After', '5');
      return new AppError(
        'Servicio no disponible temporalmente. Intenta de nuevo en unos segundos.',
        503,
        'SERVICE_UNAVAILABLE',
      );
    };
    const existsKey = (key: string) => withTimeout(opts.redis.exists(key), timeoutMs);

    let alive: number;
    try {
      alive = await existsKey(sessionKey(ctx.sub, ctx.sid));
    } catch {
      return next(redisUnavailable());
    }
    if (alive === 0) {
      let evicted: number;
      try {
        evicted = await existsKey(evictedKey(ctx.sub, ctx.sid));
      } catch {
        return next(redisUnavailable());
      }
      return next(
        evicted === 1
          ? new AppError(
              'Tu sesión se cerró porque iniciaste sesión en otro dispositivo. Vuelve a ingresar.',
              401,
              'SESSION_EVICTED',
            )
          : new AppError('Tu sesión fue cerrada. Inicia sesión de nuevo.', 401, 'SESSION_CLOSED'),
      );
    }

    res.locals['auth'] = ctx;
    next();
  };
}

/** FR-006 / SC-007: exige correo verificado (úsese después de `createAuthGuard`). */
export const requireVerifiedEmail: RequestHandler = (_req, res, next) => {
  const auth = res.locals['auth'] as AuthContext | undefined;
  if (!auth) return next(new AppError('Debes iniciar sesión', 401, 'UNAUTHORIZED'));
  if (!auth.ev) {
    return next(
      new AppError(
        'Debes verificar tu correo para realizar esta acción.',
        403,
        'EMAIL_NOT_VERIFIED',
      ),
    );
  }
  next();
};
