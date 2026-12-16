import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { FfmpegAudioExtractor } from '../../../src/infrastructure/media/ffmpeg-audio-extractor.js';

const RATE = 16_000;

/** WAV mono de 16 bits en silencio. */
function wav(seconds: number): Buffer {
  const data = seconds * RATE * 2;
  const b = Buffer.alloc(44 + data);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + data, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24);
  b.writeUInt32LE(RATE * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(data, 40);
  return b;
}

let server: Server | undefined;
afterEach(async () => {
  server?.closeAllConnections();
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  server = undefined;
});

async function serve(sendBytes: (total: number) => number): Promise<string> {
  const body = wav(20);
  server = createServer((_req, res) => {
    const sent = sendBytes(body.length);
    res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': body.length });
    if (sent === body.length) res.end(body);
    else res.write(body.subarray(0, sent), () => setTimeout(() => res.destroy(), 50));
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v?X-Amz-Signature=secreta`;
}

async function extract(url: string) {
  const parts = [];
  for await (const p of new FfmpegAudioExtractor().extract(url, 20, 20)) parts.push(p);
  return parts;
}

describe('FfmpegAudioExtractor: conexión con el almacenamiento', () => {
  it('con la descarga completa entrega el audio', async () => {
    const parts = await extract(await serve((n) => n));
    expect(parts).toHaveLength(1);
    expect(Buffer.from(parts[0]!.bytes.subarray(0, 4)).toString()).toBe('OggS');
  });

  it('si el almacenamiento corta la descarga, falla sin tumbar el proceso ni dar audio incompleto', async () => {
    const url = await serve((n) => Math.floor(n / 2));
    const err = (await extract(url).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe('Se cortó la descarga del video');
  });
});
