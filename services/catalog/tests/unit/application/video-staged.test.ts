import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createVideoUpload,
  removeLessonVideo,
  type VideoActor,
  type VideoDeps,
} from '../../../src/application/use-cases/video/upload.js';
import { prepareDraftLesson } from '../../../src/application/use-cases/teacher/live-draft.js';
import { DomainError } from '../../../src/domain/errors.js';
import { FakeClock } from '../../support/fakes/index.js';
import { FakeStore } from '../../support/fakes/store.js';
import { FakeVideoStorage, InMemoryLessonVideoRepository } from '../../support/fakes/video.js';

const COURSE = '11111111-1111-4111-8111-111111111111';
const LESSON = '22222222-2222-4222-8222-222222222222';
const OWNER: VideoActor = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', role: 'teacher' };

describe('video de un curso vivo: va a su borrador (spec 017, US7, R-08)', () => {
  let repo: InMemoryLessonVideoRepository;
  let deps: VideoDeps;
  let prepare: ReturnType<typeof vi.fn<VideoDeps['drafts']['prepare']>>;

  beforeEach(() => {
    repo = new InMemoryLessonVideoRepository();
    repo.addLesson({ lessonId: LESSON, courseId: COURSE, teacherId: OWNER.id, live: true });
    prepare = vi.fn<VideoDeps['drafts']['prepare']>(async () => undefined);
    let n = 0;
    deps = {
      repo,
      storage: new FakeVideoStorage(),
      clock: new FakeClock(),
      newVideoId: () => (++n).toString(16).padStart(32, '0'),
      limits: { maxBytes: 2_147_483_648, maxSeconds: 3_600 },
      presignTtlSeconds: 3_600,
      kick: () => undefined,
      kickValidation: () => undefined,
      drafts: { prepare },
    };
  });

  const upload = () =>
    createVideoUpload(deps, {
      actor: OWNER,
      courseId: COURSE,
      lessonId: LESSON,
      fileName: 'a.mp4',
      contentType: 'video/mp4',
      sizeBytes: 1_000_000,
      durationSeconds: 60,
      requestId: 'r',
    });

  it('subir prepara el borrador (lo crea si falta) antes de registrar la subida', async () => {
    await upload();
    expect(prepare).toHaveBeenCalledWith({ courseId: COURSE, lessonId: LESSON, actorId: OWNER.id });
    expect(repo.videos.size).toBe(1);
  });

  it('con el borrador en revisión no se sube nada', async () => {
    prepare.mockRejectedValueOnce(new DomainError('COURSE_LOCKED', 'en revisión'));
    await expect(upload()).rejects.toMatchObject({ code: 'COURSE_LOCKED' });
    expect(repo.videos.size).toBe(0);
  });

  it('quitar el video solo lo quita del borrador: lo publicado sigue igual', async () => {
    repo.lessons.get(LESSON)!.currentVideoId = 'f'.repeat(32);
    await removeLessonVideo(deps, {
      actor: OWNER,
      courseId: COURSE,
      lessonId: LESSON,
      requestId: 'r',
    });
    expect(prepare).toHaveBeenCalled();
    expect(repo.draftRemovals).toEqual([{ courseId: COURSE, lessonId: LESSON }]);
    expect(repo.lessons.get(LESSON)!.currentVideoId).toBe('f'.repeat(32));
    expect(repo.events).toEqual([]);
  });
});

describe('prepareDraftLesson', () => {
  let store: FakeStore;
  beforeEach(() => {
    store = new FakeStore();
    store.seedCourse({
      id: COURSE,
      status: 'published',
      teacherId: OWNER.id,
      sections: [
        { id: 's', title: 'S', lessons: [{ id: LESSON, title: 'L', durationSeconds: 60 }] },
      ],
    });
  });

  it('crea el borrador desde lo publicado si no existe, y valida que la clase esté en él', async () => {
    await prepareDraftLesson(store, store.clock, {
      courseId: COURSE,
      lessonId: LESSON,
      actorId: OWNER.id,
    });
    expect(store.drafts.get(COURSE)).toMatchObject({ status: 'editing' });
    await expect(
      prepareDraftLesson(store, store.clock, {
        courseId: COURSE,
        lessonId: 'otra',
        actorId: OWNER.id,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('un borrador en revisión bloquea los videos', async () => {
    await prepareDraftLesson(store, store.clock, {
      courseId: COURSE,
      lessonId: LESSON,
      actorId: OWNER.id,
    });
    store.drafts.get(COURSE)!.status = 'in_review';
    await expect(
      prepareDraftLesson(store, store.clock, {
        courseId: COURSE,
        lessonId: LESSON,
        actorId: OWNER.id,
      }),
    ).rejects.toMatchObject({ code: 'COURSE_LOCKED' });
  });
});
