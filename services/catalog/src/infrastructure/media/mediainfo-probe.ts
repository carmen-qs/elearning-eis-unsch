import mediaInfoFactory, { type MediaInfo } from 'mediainfo.js';
import type { MediaProbe, ReadChunk } from '../../application/ports/media-probe.js';
import type { ProbeResult } from '../../domain/lesson-video.js';

/** Tope de bytes leídos por video: con un MP4 normal basta con el encabezado y el índice. */
export const PROBE_READ_LIMIT_BYTES = 32 * 1024 * 1024;

class ReadLimitExceeded extends Error {}

const EMPTY: ProbeResult = {
  container: null,
  videoCodec: null,
  audioCodec: null,
  durationSeconds: null,
};

/**
 * MediaInfo compilado a WebAssembly (sin binarios del sistema). Lee por rangos desde el almacenamiento; una
 * instancia analiza un video a la vez (el trabajo de validación es secuencial por proceso).
 */
export class MediaInfoProbe implements MediaProbe {
  private instance: Promise<MediaInfo<'object'>> | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly readLimitBytes = PROBE_READ_LIMIT_BYTES) {}

  probe(sizeBytes: number, read: ReadChunk): Promise<ProbeResult> {
    const run = this.queue.then(() => this.analyze(sizeBytes, read));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async analyze(sizeBytes: number, read: ReadChunk): Promise<ProbeResult> {
    this.instance ??= mediaInfoFactory({ format: 'object', chunkSize: 1024 * 1024 });
    const mi = await this.instance;
    let total = 0;
    let ioError: unknown;
    let result;
    try {
      result = await mi.analyzeData(sizeBytes, async (size, offset) => {
        const length = Math.min(size, sizeBytes - offset);
        if (length <= 0) return new Uint8Array(0);
        total += length;
        if (total > this.readLimitBytes) throw new ReadLimitExceeded();
        try {
          return await read(offset, length);
        } catch (err) {
          ioError = err;
          throw err;
        }
      });
    } catch (err) {
      if (ioError) throw ioError instanceof Error ? ioError : new Error(String(ioError));
      if (err instanceof ReadLimitExceeded) return EMPTY;
      return EMPTY;
    }
    if (ioError) throw ioError instanceof Error ? ioError : new Error(String(ioError));
    const tracks = result.media?.track ?? [];
    const general = tracks.find((t) => t['@type'] === 'General');
    const video = tracks.find((t) => t['@type'] === 'Video');
    const audio = tracks.find((t) => t['@type'] === 'Audio');
    const duration = Number((general as { Duration?: number | string } | undefined)?.Duration);
    return {
      container: (general as { Format?: string } | undefined)?.Format ?? null,
      videoCodec: (video as { Format?: string } | undefined)?.Format ?? null,
      audioCodec: (audio as { Format?: string } | undefined)?.Format ?? null,
      durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : null,
    };
  }

  close(): void {
    void this.instance?.then((mi) => mi.close()).catch(() => undefined);
  }
}
