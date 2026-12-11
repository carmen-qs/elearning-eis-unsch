import { describe, expect, it } from 'vitest';
import {
  MIN_PART_BYTES,
  SINGLE_UPLOAD_MAX_BYTES,
  assertTransition,
  assessProbe,
  canTransition,
  partSizeFor,
  uploadPlan,
  validateUploadRequest,
  type LessonVideoStatus,
} from '../../../src/domain/lesson-video.js';
import { DomainError } from '../../../src/domain/errors.js';

// data-model.md §1.2: LessonVideo.status, contentType, sizeBytes, declaredDurationSeconds, partSizeBytes.
const limits = { maxBytes: 2_147_483_648, maxSeconds: 3_600 };
const GB = 1024 ** 3;

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    return err instanceof DomainError ? err.code : 'otro';
  }
  return 'ok';
};

describe('LessonVideo.status: transiciones', () => {
  const valid: Array<[LessonVideoStatus, LessonVideoStatus]> = [
    ['uploading', 'processing'],
    ['uploading', 'cancelled'],
    ['uploading', 'expired'],
    ['processing', 'ready'],
    ['processing', 'rejected'],
  ];
  it.each(valid)('%s → %s es válida', (a, b) => {
    expect(canTransition(a, b)).toBe(true);
    expect(() => assertTransition(a, b)).not.toThrow();
  });

  it.each([
    ['ready', 'processing'],
    ['rejected', 'ready'],
    ['cancelled', 'uploading'],
    ['expired', 'processing'],
    ['uploading', 'ready'],
    ['processing', 'cancelled'],
  ] as Array<[LessonVideoStatus, LessonVideoStatus]>)('%s → %s no es válida', (a, b) => {
    expect(canTransition(a, b)).toBe(false);
    expect(codeOf(() => assertTransition(a, b))).toBe('UPLOAD_CLOSED');
  });
});

describe('validateUploadRequest', () => {
  const ok = { contentType: 'video/mp4', sizeBytes: 50_000_000, durationSeconds: 600 };
  it('acepta MP4 y WebM dentro de los límites', () => {
    expect(codeOf(() => validateUploadRequest(ok, limits))).toBe('ok');
    expect(codeOf(() => validateUploadRequest({ ...ok, contentType: 'video/webm' }, limits))).toBe(
      'ok',
    );
    expect(
      codeOf(() =>
        validateUploadRequest({ ...ok, sizeBytes: 2 * GB, durationSeconds: 3600 }, limits),
      ),
    ).toBe('ok');
  });
  it('rechaza otros tipos, más de 2 GB y más de 60 min con mensajes en español', () => {
    expect(
      codeOf(() => validateUploadRequest({ ...ok, contentType: 'video/quicktime' }, limits)),
    ).toBe('VIDEO_TYPE');
    expect(codeOf(() => validateUploadRequest({ ...ok, sizeBytes: 2 * GB + 1 }, limits))).toBe(
      'VIDEO_TOO_LARGE',
    );
    expect(codeOf(() => validateUploadRequest({ ...ok, durationSeconds: 3600.5 }, limits))).toBe(
      'VIDEO_TOO_LONG',
    );
    try {
      validateUploadRequest({ ...ok, durationSeconds: 4000 }, limits);
    } catch (err) {
      expect((err as Error).message).toBe('El video supera el máximo de 60 minutos');
    }
  });
  it('respeta límites más bajos de la configuración', () => {
    expect(
      codeOf(() =>
        validateUploadRequest({ ...ok, durationSeconds: 700 }, { ...limits, maxSeconds: 600 }),
      ),
    ).toBe('VIDEO_TOO_LONG');
  });
});

describe('LessonVideo.partSizeBytes y modo de subida', () => {
  it('hasta 100 MB es una subida simple', () => {
    expect(uploadPlan(SINGLE_UPLOAD_MAX_BYTES)).toEqual({ mode: 'single' });
  });
  it('por encima, multipart con partes de al menos 10 MB y como máximo 1 000 partes', () => {
    expect(partSizeFor(SINGLE_UPLOAD_MAX_BYTES + 1)).toBe(MIN_PART_BYTES);
    expect(uploadPlan(500 * 1024 * 1024)).toEqual({
      mode: 'multipart',
      partSize: MIN_PART_BYTES,
      partCount: 50,
    });
    const big = uploadPlan(2 * GB);
    expect(big.mode).toBe('multipart');
    if (big.mode === 'multipart') {
      expect(big.partSize).toBeGreaterThanOrEqual(MIN_PART_BYTES);
      expect(big.partCount).toBeLessThanOrEqual(1_000);
      expect(big.partCount * big.partSize).toBeGreaterThanOrEqual(2 * GB);
    }
    // 25 GB hipotéticos: la parte crece para no pasar de 1 000
    expect(partSizeFor(25 * GB)).toBe(Math.ceil((25 * GB) / 1000));
  });
});

describe('assessProbe (validación en el servidor)', () => {
  const mp4 = {
    container: 'MPEG-4',
    videoCodec: 'AVC',
    audioCodec: 'AAC',
    durationSeconds: 1820.4,
  };
  it('MP4 H.264 + AAC y WebM VP9/AV1 + Opus/Vorbis son válidos (audio opcional)', () => {
    expect(assessProbe(mp4, 'video/mp4', limits.maxSeconds)).toEqual({
      ok: true,
      durationSeconds: 1820.4,
    });
    for (const videoCodec of ['VP9', 'AV1']) {
      for (const audioCodec of ['Opus', 'Vorbis', null]) {
        expect(
          assessProbe(
            { container: 'WebM', videoCodec, audioCodec, durationSeconds: 20 },
            'video/webm',
            limits.maxSeconds,
          ).ok,
        ).toBe(true);
      }
    }
    expect(assessProbe({ ...mp4, audioCodec: null }, 'video/mp4', limits.maxSeconds).ok).toBe(true);
  });
  it('H.265 se rechaza con el formato aceptado en el mensaje', () => {
    expect(assessProbe({ ...mp4, videoCodec: 'HEVC' }, 'video/mp4', limits.maxSeconds)).toEqual({
      ok: false,
      reason: 'Formato de video no compatible: usa MP4 (H.264 + AAC) o WebM (VP9/AV1 + Opus)',
    });
  });
  it('un contenedor que no coincide con el tipo declarado se rechaza', () => {
    const r = assessProbe({ ...mp4, container: 'WebM', videoCodec: 'VP9' }, 'video/mp4', 3600);
    expect(r.ok).toBe(false);
  });
  it('sin pista de video o sin duración: archivo dañado o no es un video', () => {
    expect(assessProbe({ ...mp4, videoCodec: null }, 'video/mp4', 3600)).toEqual({
      ok: false,
      reason: 'No se pudo leer el video: el archivo está dañado o no es un video',
    });
    expect(assessProbe({ ...mp4, durationSeconds: null }, 'video/mp4', 3600).ok).toBe(false);
  });
  it('dura más de 60 min (con 2 s de tolerancia) → rechazado', () => {
    expect(assessProbe({ ...mp4, durationSeconds: 3601.9 }, 'video/mp4', 3600).ok).toBe(true);
    expect(assessProbe({ ...mp4, durationSeconds: 3602.5 }, 'video/mp4', 3600)).toEqual({
      ok: false,
      reason: 'El video dura más de 60 minutos',
    });
  });
});
