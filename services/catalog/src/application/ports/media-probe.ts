import type { ProbeResult } from '../../domain/lesson-video.js';

export type ReadChunk = (offset: number, length: number) => Promise<Uint8Array>;

/**
 * Lee el contenedor, los códecs y la duración leyendo solo trozos del archivo (sin descargarlo). Un archivo
 * ilegible devuelve campos `null`; un error de E/S se lanza (el trabajo se reintenta).
 */
export interface MediaProbe {
  probe(sizeBytes: number, read: ReadChunk): Promise<ProbeResult>;
}
