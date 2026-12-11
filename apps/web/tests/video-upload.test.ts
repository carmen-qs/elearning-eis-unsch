import { describe, expect, it } from 'vitest';
import {
  MAX_VIDEO_BYTES,
  checkVideoFile,
  formatBytes,
  uploadVideo,
  type PutFn,
  type UploadApi,
} from '../src/lib/video-upload';

const MB = 1024 * 1024;

/** Archivo mínimo con lo que usa la librería (sin DOM). */
const fakeFile = (size: number, type = 'video/mp4', name = 'clase.mp4') =>
  ({
    name,
    type,
    size,
    lastModified: 1,
    slice: (a: number, b: number) => ({ size: Math.min(b, size) - a, start: a }) as unknown as Blob,
  }) as unknown as File;

describe('checkVideoFile (antes de subir nada)', () => {
  it('acepta MP4 y WebM dentro de los límites', () => {
    expect(checkVideoFile(fakeFile(50 * MB), 600)).toBeNull();
    expect(checkVideoFile(fakeFile(50 * MB, 'video/webm', 'a.webm'), 3600)).toBeNull();
  });
  it('rechaza otros formatos, más de 2 GB y más de 60 min con mensajes en español', () => {
    expect(checkVideoFile(fakeFile(10, 'video/quicktime', 'a.mov'), 10)).toBe(
      'Solo se aceptan videos MP4 o WebM',
    );
    expect(checkVideoFile(fakeFile(MAX_VIDEO_BYTES + 1), 10)).toBe(
      'El video supera el máximo de 2 GB',
    );
    expect(checkVideoFile(fakeFile(10), 3601)).toBe('El video supera el máximo de 60 minutos');
    expect(checkVideoFile(fakeFile(10), null)).toBe(
      'No se pudo leer la duración del video: revisa que el archivo no esté dañado',
    );
  });
  it('formatea tamaños', () => {
    expect(formatBytes(1536 * MB)).toBe('1,5 GB');
    expect(formatBytes(250 * MB)).toBe('250 MB');
  });
});

/** API y transporte falsos que registran lo que pasó. */
function harness(o: {
  mode: 'single' | 'multipart';
  partCount?: number;
  completedParts?: number[];
  failPartOnce?: number;
}) {
  const log: string[] = [];
  const failed = new Set<number>();
  const api: UploadApi = {
    create: async () => {
      log.push('create');
      return o.mode === 'single'
        ? {
            uploadId: 'u1',
            mode: 'single',
            url: 'https://s3/single',
            headers: { 'Content-Type': 'video/mp4' },
            expiresAt: '',
          }
        : {
            uploadId: 'u1',
            mode: 'multipart',
            partSize: 10 * MB,
            partCount: o.partCount!,
            expiresAt: '',
          };
    },
    parts: async (_id, numbers) => {
      log.push(`parts:${numbers.join(',')}`);
      return { parts: numbers.map((n) => ({ partNumber: n, url: `https://s3/p${n}` })) };
    },
    state: async () => {
      log.push('state');
      return {
        uploadId: 'u1',
        status: 'uploading',
        mode: 'multipart',
        partSize: 10 * MB,
        partCount: o.partCount!,
        completedParts: (o.completedParts ?? []).map((n) => ({ partNumber: n, etag: `"e${n}"` })),
      };
    },
    complete: async (_id, parts) => {
      log.push(`complete:${parts.map((p) => `${p.partNumber}=${p.etag}`).join(',')}`);
    },
    cancel: async () => {
      log.push('cancel');
    },
  };
  const put: PutFn = async (url, blob, _headers, onProgress) => {
    const n = Number(url.match(/p(\d+)$/)?.[1] ?? 0);
    if (n && n === o.failPartOnce && !failed.has(n)) {
      failed.add(n);
      throw new Error('red caída');
    }
    onProgress(blob.size);
    log.push(`put:${url.split('/').pop()}`);
    return { etag: n ? `"e${n}"` : '"single"' };
  };
  return { api, put, log };
}

describe('uploadVideo', () => {
  it('simple: crea, sube con PUT y completa; el avance llega al 100 %', async () => {
    const { api, put, log } = harness({ mode: 'single' });
    const progress: number[] = [];
    const r = await uploadVideo({
      file: fakeFile(30 * MB),
      durationSeconds: 120,
      api,
      put,
      onProgress: (p) => progress.push(p),
    });
    expect(r.uploadId).toBe('u1');
    expect(log).toEqual(['create', 'put:single', 'complete:']);
    expect(progress.at(-1)).toBe(1);
  });

  it('multipart: pide URLs en lotes de hasta 20, sube cada parte y completa con los ETag en orden', async () => {
    const { api, put, log } = harness({ mode: 'multipart', partCount: 23 });
    await uploadVideo({
      file: fakeFile(225 * MB),
      durationSeconds: 600,
      api,
      put,
      onProgress: () => undefined,
    });
    expect(log.filter((l) => l.startsWith('parts:'))).toEqual([
      `parts:${Array.from({ length: 20 }, (_, i) => i + 1).join(',')}`,
      'parts:21,22,23',
    ]);
    expect(log.filter((l) => l.startsWith('put:'))).toHaveLength(23);
    const complete = log.at(-1)!;
    expect(complete.startsWith('complete:1="e1",2="e2"')).toBe(true);
    expect(complete.endsWith('23="e23"')).toBe(true);
  });

  it('reintenta una parte que falla por la red', async () => {
    const { api, put, log } = harness({ mode: 'multipart', partCount: 3, failPartOnce: 2 });
    await uploadVideo({
      file: fakeFile(25 * MB),
      durationSeconds: 60,
      api,
      put,
      onProgress: () => undefined,
      retryDelayMs: 0,
    });
    expect(log.filter((l) => l === 'put:p2')).toHaveLength(1);
    expect(log.at(-1)).toBe('complete:1="e1",2="e2",3="e3"');
  });

  it('reanuda: consulta el estado y no repite las partes ya subidas', async () => {
    const { api, put, log } = harness({ mode: 'multipart', partCount: 4, completedParts: [1, 2] });
    await uploadVideo({
      file: fakeFile(35 * MB),
      durationSeconds: 60,
      api,
      put,
      onProgress: () => undefined,
      resumeUploadId: 'u1',
    });
    expect(log).not.toContain('create');
    expect(log).toContain('state');
    expect(log.filter((l) => l.startsWith('put:'))).toEqual(['put:p3', 'put:p4']);
    expect(log.at(-1)).toBe('complete:1="e1",2="e2",3="e3",4="e4"');
  });

  it('cancelar aborta la subida en el servidor', async () => {
    const { api, put, log } = harness({ mode: 'multipart', partCount: 30 });
    const ctrl = new AbortController();
    const slowPut: PutFn = async (...args) => {
      ctrl.abort();
      return put(...args);
    };
    await expect(
      uploadVideo({
        file: fakeFile(295 * MB),
        durationSeconds: 60,
        api,
        put: slowPut,
        onProgress: () => undefined,
        signal: ctrl.signal,
      }),
    ).rejects.toThrow('Subida cancelada');
    expect(log).toContain('cancel');
    expect(log.some((l) => l.startsWith('complete'))).toBe(false);
  });
});
