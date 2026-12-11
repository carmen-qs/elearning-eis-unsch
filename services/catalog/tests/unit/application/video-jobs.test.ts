import { beforeEach, describe, expect, it } from 'vitest';
import {
  cleanupVideos,
  validateNextVideo,
  type VideoJobDeps,
} from '../../../src/application/use-cases/video/jobs.js';
import {
  REJECT_CODEC,
  REJECT_UNREADABLE,
  videoObjectKey,
  type ProbeResult,
} from '../../../src/domain/lesson-video.js';
import { FakeClock, FakeLogger } from '../../support/fakes/index.js';
import {
  FakeProbe,
  FakeVideoStorage,
  InMemoryLessonVideoRepository,
} from '../../support/fakes/video.js';

const COURSE = '11111111-1111-4111-8111-111111111111';
const LESSON = '22222222-2222-4222-8222-222222222222';
const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OLD = 'a'.repeat(32);
const NEW = 'b'.repeat(32);

const h264: ProbeResult = {
  container: 'MPEG-4',
  videoCodec: 'AVC',
  audioCodec: 'AAC',
  durationSeconds: 754.36,
};

let repo: InMemoryLessonVideoRepository;
let storage: FakeVideoStorage;
let probe: FakeProbe;
let clock: FakeClock;
let deps: VideoJobDeps;
let kicks: number;

async function processingUpload(id = NEW) {
  await repo.createUpload({
    id,
    lessonId: LESSON,
    courseId: COURSE,
    contentType: 'video/mp4',
    sizeBytes: 1000,
    declaredDurationSeconds: 754,
    multipartUploadId: null,
    partSizeBytes: null,
    uploadExpiresAt: new Date(clock.now().getTime() + 86_400_000),
    createdBy: OWNER,
  });
  await repo.leaveUploading(id, 'processing');
  storage.objects.set(videoObjectKey(id), { size: 1000, contentType: 'video/mp4' });
}

beforeEach(() => {
  repo = new InMemoryLessonVideoRepository();
  repo.addLesson({ lessonId: LESSON, courseId: COURSE, teacherId: OWNER, durationSeconds: 600 });
  storage = new FakeVideoStorage();
  probe = new FakeProbe(h264);
  clock = new FakeClock();
  repo.now = () => clock.now();
  kicks = 0;
  deps = {
    repo,
    storage,
    probe,
    clock,
    logger: new FakeLogger(),
    maxSeconds: 3_600,
    leaseMs: 300_000,
    kick: () => kicks++,
  };
});

describe('validateNextVideo', () => {
  it('sin trabajo devuelve none', async () => {
    expect(await validateNextVideo(deps)).toBe('none');
  });

  it('H.264 + AAC → ready: vigente y duración de la clase, evento con el reemplazado, caché del curso', async () => {
    // Había un video anterior vigente: se reemplaza y sus objetos van a la cola de borrado.
    await processingUpload(OLD);
    await validateNextVideo(deps);
    await processingUpload(NEW);
    expect(await validateNextVideo(deps)).toBe('ready');
    const lesson = repo.lessons.get(LESSON)!;
    expect(lesson.currentVideoId).toBe(NEW);
    expect(lesson.durationSeconds).toBe(754);
    expect(repo.videos.get(NEW)).toMatchObject({ status: 'ready', durationSeconds: 754.36 });
    expect(repo.videos.has(OLD)).toBe(false);
    expect(repo.deletions.has(OLD)).toBe(true);
    const ev = repo.events.at(-1)!;
    expect(ev.type).toBe('lesson.video.ready');
    expect(ev.payload).toEqual({
      lessonId: LESSON,
      courseId: COURSE,
      videoId: NEW,
      durationSeconds: 754.36,
      replacedVideoId: OLD,
    });
    expect(repo.cacheBumps).toContain(COURSE);
    expect(kicks).toBe(2);
  });

  it('H.265 → rejected con motivo en español, objeto a la cola y el vigente intacto', async () => {
    repo.lessons.get(LESSON)!.currentVideoId = OLD;
    probe.result = { ...h264, videoCodec: 'HEVC' };
    await processingUpload(NEW);
    expect(await validateNextVideo(deps)).toBe('rejected');
    expect(repo.videos.get(NEW)).toMatchObject({
      status: 'rejected',
      rejectionReason: REJECT_CODEC,
    });
    expect(repo.deletions.has(NEW)).toBe(true);
    expect(repo.lessons.get(LESSON)?.currentVideoId).toBe(OLD);
    expect(repo.events).toHaveLength(0);
  });

  it('más de 60 min o un archivo que no es video → rejected', async () => {
    probe.result = { ...h264, durationSeconds: 3_700 };
    await processingUpload(NEW);
    await validateNextVideo(deps);
    expect(repo.videos.get(NEW)?.rejectionReason).toBe('El video dura más de 60 minutos');

    const other = 'c'.repeat(32);
    probe.result = { container: null, videoCodec: null, audioCodec: null, durationSeconds: null };
    await processingUpload(other);
    await validateNextVideo(deps);
    expect(repo.videos.get(other)?.rejectionReason).toBe(REJECT_UNREADABLE);
  });

  it('si el objeto no existe se rechaza pidiendo volver a subirlo', async () => {
    await processingUpload(NEW);
    storage.objects.clear();
    expect(await validateNextVideo(deps)).toBe('rejected');
    expect(repo.videos.get(NEW)?.rejectionReason).toMatch(/vuelve a subirlo/);
  });

  it('un error de lectura (E/S) no rechaza: el lease vence y otra instancia lo reintenta', async () => {
    probe.result = new Error('ECONNRESET');
    await processingUpload(NEW);
    await expect(validateNextVideo(deps)).rejects.toThrow('ECONNRESET');
    expect(repo.videos.get(NEW)?.status).toBe('processing');
    probe.result = h264;
    // mientras dure el lease nadie más lo toma
    expect(await validateNextVideo(deps)).toBe('none');
    clock.advance(300_001);
    expect(await validateNextVideo(deps)).toBe('ready');
  });
});

describe('cleanupVideos', () => {
  it('spec 017: borra los videos staged huérfanos listos hace más de 7 días', async () => {
    const r = await cleanupVideos(deps);
    expect(r.orphanStaged).toBe(0);
    expect(repo.orphanPurges).toEqual([new Date(clock.now().getTime() - 7 * 86_400_000)]);
  });

  it('vence subidas de más de 24 h, borra los objetos encolados y purga filas terminales viejas', async () => {
    await repo.createUpload({
      id: NEW,
      lessonId: LESSON,
      courseId: COURSE,
      contentType: 'video/mp4',
      sizeBytes: 10,
      declaredDurationSeconds: 10,
      multipartUploadId: null,
      partSizeBytes: null,
      uploadExpiresAt: new Date(clock.now().getTime() + 86_400_000),
      createdBy: OWNER,
    });
    clock.advance(86_400_001);
    repo.deletions.set(OLD, 0);
    storage.failDeleteFor.add(OLD);
    const r1 = await cleanupVideos(deps);
    expect(r1).toMatchObject({ expired: 1, deleted: 1, failed: 1 });
    expect(repo.videos.get(NEW)?.status).toBe('expired');
    expect(storage.deleted).toEqual([NEW]);
    // el que falló queda en la cola para el siguiente ciclo
    expect(repo.deletions.get(OLD)).toBe(1);
    storage.failDeleteFor.clear();
    const r2 = await cleanupVideos(deps);
    expect(r2).toMatchObject({ deleted: 1, failed: 0 });
    expect(repo.deletions.size).toBe(0);
    // 30 días después la fila `expired` se purga
    clock.advance(31 * 86_400_000);
    expect((await cleanupVideos(deps)).purged).toBe(1);
  });
});
