import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import ffmpegStatic from 'ffmpeg-static';
import type { AudioExtractor, AudioPart } from '../../application/ports/index.js';

/** Tope de Groq por archivo. */
export const MAX_PART_BYTES = 25 * 1024 * 1024;

const INTERRUPTED = 'Se cortó la descarga del video';

const PASS_HEADERS = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'etag',
  'last-modified',
];

/**
 * Puente HTTP en 127.0.0.1 hacia la URL firmada: el ffmpeg estático se cae (SIGSEGV) al resolver nombres de host,
 * así que Node hace DNS, TLS y las peticiones por rangos, y ffmpeg solo habla con la dirección local. La URL firmada
 * nunca llega a los argumentos del proceso. `interrupted()` indica si el almacenamiento cortó una descarga: ffmpeg
 * puede terminar con código 0 y solo una parte del audio.
 */
async function startBridge(
  sourceUrl: string,
): Promise<{ url: string; interrupted(): boolean; close(): Promise<void> }> {
  let interrupted = false;
  const server: Server = createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    const ac = new AbortController();
    res.on('close', () => ac.abort());
    fetch(sourceUrl, {
      method: req.method,
      headers: req.headers.range ? { Range: req.headers.range } : {},
      signal: ac.signal,
    }).then(
      (up) => {
        const headers: Record<string, string> = {};
        for (const h of PASS_HEADERS) {
          const v = up.headers.get(h);
          if (v) headers[h] = v;
        }
        res.writeHead(up.status, headers);
        if (!up.body || req.method === 'HEAD') return void res.end();
        const body = Readable.fromWeb(up.body as import('node:stream/web').ReadableStream);
        // Sin este manejador, un corte de la conexión es un error no capturado y termina el proceso entero.
        body.on('error', () => {
          // ffmpeg cierra por su cuenta al saltar a otro rango o al terminar: eso no es un corte.
          if (!ac.signal.aborted) interrupted = true;
          res.destroy();
        });
        body.pipe(res);
      },
      () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      },
    );
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/video`,
    interrupted: () => interrupted,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

/**
 * Audio del video en partes Opus mono de 16 kHz y 24 kbps (≈ 180 KB por minuto). ffmpeg lee el video por rangos
 * (no lo descarga entero) y escribe a memoria: nada queda en disco (servicio sin estado). Los errores nunca incluyen
 * la URL.
 */
export class FfmpegAudioExtractor implements AudioExtractor {
  constructor(
    private readonly binary: string = ffmpegStatic as unknown as string,
    private readonly timeoutMs = 10 * 60_000,
  ) {}

  async *extract(
    sourceUrl: string,
    partSeconds: number,
    totalSeconds: number,
  ): AsyncIterable<AudioPart> {
    const bridge = await startBridge(sourceUrl);
    try {
      for (let index = 0, offset = 0; offset < totalSeconds; index++, offset += partSeconds) {
        const durationSeconds = Math.min(partSeconds, totalSeconds - offset);
        const bytes = await this.run([
          '-v',
          'error',
          '-nostdin',
          '-ss',
          String(offset),
          '-t',
          String(durationSeconds),
          '-i',
          bridge.url,
          '-vn',
          '-ac',
          '1',
          '-ar',
          '16000',
          '-c:a',
          'libopus',
          '-b:a',
          '24k',
          '-f',
          'ogg',
          'pipe:1',
        ]).catch((err: unknown) => {
          throw bridge.interrupted() ? new Error(INTERRUPTED) : err;
        });
        if (bridge.interrupted()) throw new Error(INTERRUPTED);
        if (bytes.length > MAX_PART_BYTES) throw new Error('La parte de audio supera 25 MB');
        yield { index, offsetSeconds: offset, durationSeconds, bytes, mime: 'audio/ogg' };
      }
    } finally {
      await bridge.close();
    }
  }

  private run(args: string[]): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      const p = spawn(this.binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      const out: Buffer[] = [];
      let size = 0;
      p.stdout.on('data', (c: Buffer) => {
        size += c.length;
        if (size > MAX_PART_BYTES) p.kill('SIGKILL');
        else out.push(c);
      });
      p.stderr.resume();
      const timer = setTimeout(() => p.kill('SIGKILL'), this.timeoutMs);
      p.on('error', () => {
        clearTimeout(timer);
        reject(new Error('No se pudo ejecutar ffmpeg'));
      });
      p.on('close', (code, signal) => {
        clearTimeout(timer);
        if (size > MAX_PART_BYTES) reject(new Error('La parte de audio supera 25 MB'));
        else if (code !== 0) {
          reject(new Error(`ffmpeg no pudo extraer el audio (${code ?? signal ?? 'sin código'})`));
        } else resolve(new Uint8Array(Buffer.concat(out)));
      });
    });
  }
}
