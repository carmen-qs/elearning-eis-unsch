/**
 * Cliente HTTP único. En el navegador usa rutas relativas (`/api/<servicio>/…`, mismo origen que la web: la
 * cookie de refresco y el gateway funcionan sin CORS). En el servidor usa `GATEWAY_INTERNAL_URL`.
 */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly details?: unknown,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
  get isNetwork() {
    return this.status === 0;
  }
}

export const NETWORK_MESSAGE =
  'No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.';

const base = () =>
  typeof window === 'undefined'
    ? (process.env['GATEWAY_INTERNAL_URL'] ?? 'http://localhost:8080')
    : '';

export interface ApiInit extends Omit<RequestInit, 'body'> {
  json?: unknown;
  token?: string | undefined;
  next?: { revalidate?: number | false; tags?: string[] };
}

function parseJson(text: string): unknown {
  try {
    return text ? (JSON.parse(text) as unknown) : undefined;
  } catch {
    return undefined;
  }
}

export async function api<T>(path: string, init: ApiInit = {}): Promise<T> {
  const { json, token, next, headers, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(`${base()}${path}`, {
      ...rest,
      headers: {
        Accept: 'application/json',
        ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
      ...(next ? { next } : {}),
    } as RequestInit);
  } catch {
    throw new ApiError(NETWORK_MESSAGE, 0, 'NETWORK_ERROR');
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const body = parseJson(text);
  if (!res.ok) {
    const e = (
      body as { error?: { code?: string; message?: string; details?: unknown } } | undefined
    )?.error;
    const retry = Number(res.headers.get('retry-after'));
    throw new ApiError(
      e?.message ?? 'Ocurrió un error inesperado. Inténtalo de nuevo en unos minutos.',
      res.status,
      e?.code ?? 'UNKNOWN',
      e?.details,
      Number.isFinite(retry) && retry > 0 ? retry : undefined,
    );
  }
  return body as T;
}

/** Errores de validación por campo (`details: [{ campo, motivo }]`) → `{ campo: motivo }`. */
export function fieldErrors(err: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (err instanceof ApiError && Array.isArray(err.details)) {
    for (const d of err.details as Array<{ campo?: string; motivo?: string }>) {
      if (d?.campo && d.motivo) out[d.campo.split('.').pop() as string] = d.motivo;
    }
  }
  return out;
}

/**
 * Como `api`, pero devuelve la `Response` cruda si es 2xx (para leer flujos SSE o binarios) y lanza `ApiError`
 * con el cuerpo de error del servidor si no lo es.
 */
export async function apiRaw(path: string, init: ApiInit = {}): Promise<Response> {
  const { json, token, headers, next: _next, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(`${base()}${path}`, {
      ...rest,
      headers: {
        ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
    });
  } catch {
    throw new ApiError(NETWORK_MESSAGE, 0, 'NETWORK_ERROR');
  }
  if (res.ok) return res;
  const body = parseJson(await res.text());
  const e = (body as { error?: { code?: string; message?: string; details?: unknown } } | undefined)
    ?.error;
  const retry = Number(res.headers.get('retry-after'));
  throw new ApiError(
    e?.message ?? 'Ocurrió un error inesperado. Inténtalo de nuevo en unos minutos.',
    res.status,
    e?.code ?? 'UNKNOWN',
    e?.details,
    Number.isFinite(retry) && retry > 0 ? retry : undefined,
  );
}
