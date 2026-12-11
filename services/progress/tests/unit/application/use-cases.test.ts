import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { DomainError } from '../../../src/domain/errors.js';
import { CourseProgressUseCase } from '../../../src/application/use-cases/course-progress.js';
import { FlushProgressUseCase } from '../../../src/application/use-cases/flush-progress.js';
import { HeartbeatUseCase } from '../../../src/application/use-cases/heartbeat.js';
import { CompleteLessonUseCase } from '../../../src/application/use-cases/complete-lesson.js';
import { PlaybackUseCase } from '../../../src/application/use-cases/playback.js';
import { FakeVideoSigner } from '../../../src/infrastructure/video/fake-signer.js';
import {
  FakeClock,
  MemoryAccess,
  MemoryHeartbeats,
  MemoryOutlines,
  MemoryStore,
  silentLogger,
} from '../../support/fakes.js';

const USER = randomUUID();
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return e instanceof DomainError ? e.code : 'other:' + String(e);
  }
};

function setup() {
  const clock = new FakeClock();
  const outlines = new MemoryOutlines();
  const access = new MemoryAccess();
  const heartbeats = new MemoryHeartbeats();
  const store = new MemoryStore();
  const course = outlines.add(4, 75);
  access.grant(USER, course.courseId);
  const playback = new PlaybackUseCase({
    access,
    outlines,
    signer: new FakeVideoSigner(),
    reader: store,
    heartbeats,
    clock,
  });
  const heartbeat = new HeartbeatUseCase({ access, outlines, heartbeats, clock });
  const complete = new CompleteLessonUseCase({ access, outlines, heartbeats, clock });
  const progress = new CourseProgressUseCase({
    access,
    outlines,
    reader: store,
    heartbeats,
    clock,
  });
  const flush = new FlushProgressUseCase({
    uow: store,
    heartbeats,
    outlines,
    clock,
    logger: silentLogger,
  });
  const beat = (lesson: number, pos: number, user = USER) =>
    heartbeat.execute({
      userId: user,
      courseId: course.courseId,
      lessonId: course.lessons[lesson]!.id,
      positionSeconds: pos,
    });
  return {
    clock,
    outlines,
    access,
    heartbeats,
    store,
    course,
    playback,
    heartbeat,
    complete,
    progress,
    flush,
    beat,
  };
}

describe('PlaybackUseCase', () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => {
    s = setup();
  });
  const play = (lesson = 0, user = USER, courseId = s.course.courseId) =>
    s.playback.execute({ userId: user, courseId, lessonId: s.course.lessons[lesson]!.id });

  it('devuelve una URL firmada de 15 min, subtítulos y la posición de retoma', async () => {
    const first = await play();
    expect(first.resumePositionSeconds).toBe(0);
    expect(new Date(first.expiresAt).getTime() - s.clock.now().getTime()).toBe(900_000);
    expect(first.url).toContain('abcdef1234567890');
    expect(first.kind).toBe('file');
    expect(first.captionsUrl).toContain('captions.es.vtt');
    expect(first.embedUrl).toBeNull();
    await s.beat(0, 200);
    expect((await play()).resumePositionSeconds).toBe(200);
  });
  it('una clase completada vuelve a empezar', async () => {
    await s.beat(0, 580);
    expect((await play()).resumePositionSeconds).toBe(0);
  });
  it('sin acceso: NO_ACCESS; sin video: VIDEO_NOT_AVAILABLE; clase de otro curso: NOT_FOUND', async () => {
    expect(await code(play(0, randomUUID()))).toBe('NO_ACCESS');
    const noVideo = s.outlines.add(2, 75, null);
    s.access.grant(USER, noVideo.courseId);
    expect(
      await code(
        s.playback.execute({
          userId: USER,
          courseId: noVideo.courseId,
          lessonId: noVideo.lessons[0]!.id,
        }),
      ),
    ).toBe('VIDEO_NOT_AVAILABLE');
    expect(
      await code(
        s.playback.execute({ userId: USER, courseId: s.course.courseId, lessonId: randomUUID() }),
      ),
    ).toBe('NOT_FOUND');
    expect(
      await code(
        s.playback.execute({ userId: USER, courseId: randomUUID(), lessonId: randomUUID() }),
      ),
    ).toBe('NO_ACCESS');
  });
  it('la dueña del curso y la Dirección ven sin inscripción; otra docente no', async () => {
    const lessonId = s.course.lessons[0]!.id;
    const courseId = s.course.courseId;
    const owner = await s.playback.execute({
      userId: s.course.teacherId,
      role: 'teacher',
      courseId,
      lessonId,
    });
    expect(owner.url).toContain('abcdef1234567890');
    const director = await s.playback.execute({
      userId: randomUUID(),
      role: 'director',
      courseId,
      lessonId,
    });
    expect(director.resumePositionSeconds).toBe(0);
    expect(
      await code(s.playback.execute({ userId: randomUUID(), role: 'teacher', courseId, lessonId })),
    ).toBe('NO_ACCESS');
    // la dueña ve aunque Redis de accesos esté caído (no lo consulta)
    s.access.down = true;
    expect(
      await code(
        s.playback.execute({ userId: s.course.teacherId, role: 'teacher', courseId, lessonId }),
      ),
    ).toBe('ok');
  });
  it('curso en revisión (FR-030): solo la Dirección lo ve; borradores y rechazados no', async () => {
    const lessonId = s.course.lessons[0]!.id;
    const courseId = s.course.courseId;
    s.course.status = 'in_review';
    s.access.grant(USER, courseId); // aunque tuviera un acceso, un alumno no ve un curso no publicado
    const director = await s.playback.execute({
      userId: randomUUID(),
      role: 'director',
      courseId,
      lessonId,
    });
    expect(director.url).toContain('abcdef1234567890');
    expect(director.captionsUrl).toContain('captions.es.vtt');
    expect(await code(play())).toBe('NOT_FOUND');
    expect(
      await code(
        s.playback.execute({ userId: s.course.teacherId, role: 'teacher', courseId, lessonId }),
      ),
    ).toBe('NO_ACCESS'); // la dueña revisa en su panel; el reproductor solo le sirve con el curso publicado
    expect(
      await code(s.playback.execute({ userId: randomUUID(), role: 'teacher', courseId, lessonId })),
    ).toBe('NO_ACCESS');
    for (const status of ['draft', 'rejected'] as const) {
      s.course.status = status;
      expect(
        await code(
          s.playback.execute({ userId: randomUUID(), role: 'director', courseId, lessonId }),
        ),
      ).toBe('NOT_FOUND');
    }
  });
  it('si la copia del temario dice «sin video», lo vuelve a pedir: el video recién listo se ve al momento', async () => {
    const lesson = s.course.lessons[0]!;
    s.outlines.stale.set(s.course.courseId, {
      ...s.course,
      lessons: s.course.lessons.map((l) => ({ ...l, videoUid: null, videoPending: true })),
    });
    expect((await play()).url).toContain('abcdef1234567890');
    expect(s.outlines.freshCalls).toBe(1);
    // con video en la copia no se vuelve a pedir
    s.outlines.stale.clear();
    await play();
    expect(s.outlines.freshCalls).toBe(1);
    // sin video de verdad: un solo reintento y el aviso de siempre
    lesson.videoUid = null;
    expect(await code(play())).toBe('VIDEO_NOT_AVAILABLE');
    expect(s.outlines.freshCalls).toBe(2);
  });
  it('video en proceso: VIDEO_PROCESSING', async () => {
    const pending = s.outlines.add(1, 75, null);
    pending.lessons[0]!.videoPending = true;
    s.access.grant(USER, pending.courseId);
    expect(
      await code(
        s.playback.execute({
          userId: USER,
          courseId: pending.courseId,
          lessonId: pending.lessons[0]!.id,
        }),
      ),
    ).toBe('VIDEO_PROCESSING');
  });
  it('catálogo o acceso caídos: SERVICE_UNAVAILABLE', async () => {
    s.outlines.down = true;
    expect(await code(play())).toBe('SERVICE_UNAVAILABLE');
    s.outlines.down = false;
    s.access.down = true;
    expect(await code(play())).toBe('SERVICE_UNAVAILABLE');
  });
});

describe('CompleteLessonUseCase (spec 015, FR-027)', () => {
  it('una clase sin video se marca vista como si se hubiera visto entera; cuenta para terminar el curso', async () => {
    const s = setup();
    for (const l of s.course.lessons) l.videoUid = null;
    for (const l of s.course.lessons.slice(0, 3)) {
      await s.complete.execute({ userId: USER, courseId: s.course.courseId, lessonId: l.id });
    }
    expect(s.heartbeats.recorded.at(-1)).toMatchObject({ positionSeconds: 600, completed: true });
    expect(await s.flush.execute()).toEqual({ flushed: 3, completions: 1 }); // 75 %: emite course.completed
  });
  it('con video (o procesándose): LESSON_HAS_VIDEO; sin acceso: NO_ACCESS; otra clase: NOT_FOUND', async () => {
    const s = setup();
    const run = (lessonId: string, userId = USER) =>
      s.complete.execute({ userId, courseId: s.course.courseId, lessonId });
    expect(await code(run(s.course.lessons[0]!.id))).toBe('LESSON_HAS_VIDEO');
    s.course.lessons[1]!.videoUid = null;
    s.course.lessons[1]!.videoPending = true;
    expect(await code(run(s.course.lessons[1]!.id))).toBe('LESSON_HAS_VIDEO');
    s.course.lessons[2]!.videoUid = null;
    expect(await code(run(s.course.lessons[2]!.id, randomUUID()))).toBe('NO_ACCESS');
    expect(await code(run(randomUUID()))).toBe('NOT_FOUND');
    expect(s.heartbeats.recorded).toEqual([]);
  });
});

describe('HeartbeatUseCase', () => {
  it('recorta la posición, marca completada ≥ 90 % y no desmarca', async () => {
    const s = setup();
    expect(await s.beat(0, 100)).toBe('recorded');
    await s.beat(0, 9999);
    expect(s.heartbeats.recorded.at(-1)).toMatchObject({ positionSeconds: 600, completed: true });
    await s.beat(0, 10);
    expect(
      (await s.heartbeats.overlay(USER, [s.course.lessons[0]!.id])).get(s.course.lessons[0]!.id),
    ).toEqual({ positionSeconds: 10, completed: true });
  });
  it('rechaza sin acceso, clase ajena y Redis caído; limita sin perder la finalización', async () => {
    const s = setup();
    expect(await code(s.beat(0, 10, randomUUID()))).toBe('NO_ACCESS');
    expect(
      await code(
        s.heartbeat.execute({
          userId: USER,
          courseId: s.course.courseId,
          lessonId: randomUUID(),
          positionSeconds: 1,
        }),
      ),
    ).toBe('NOT_FOUND');
    s.heartbeats.throttle = true;
    expect(await s.beat(0, 10)).toBe('throttled');
    expect(await s.beat(0, 560)).toBe('recorded'); // completa: nunca se limita
    s.heartbeats.down = true;
    expect(await code(s.beat(1, 10))).toBe('SERVICE_UNAVAILABLE');
  });
});

describe('FlushProgressUseCase y CourseProgressUseCase', () => {
  it('vuelca, ofrece el avance (incluso sin volcar) y emite course.completed una sola vez', async () => {
    const s = setup();
    await s.beat(0, 590);
    await s.beat(1, 600);
    // Antes del volcado ya se ve
    const live = await s.progress.execute(USER, s.course.courseId);
    expect(live).toMatchObject({ completedLessons: 2, progressPct: 50, courseCompleted: false });
    expect(await s.flush.execute()).toEqual({ flushed: 2, completions: 0 });
    expect(s.heartbeats.dirty.size).toBe(0);
    await s.beat(2, 600); // 3 de 4 = 75 %
    expect(await s.flush.execute()).toEqual({ flushed: 1, completions: 1 });
    expect(s.store.events.map((e) => e.type)).toEqual(['course.completed']);
    await s.beat(3, 600);
    expect(await s.flush.execute()).toEqual({ flushed: 1, completions: 0 });
    expect(s.store.events).toHaveLength(1);
    expect(s.store.appended.length).toBe(4);
    const done = await s.progress.execute(USER, s.course.courseId);
    expect(done).toMatchObject({ progressPct: 100, courseCompleted: true });
  });
  it('un latido durante el volcado no se pierde (versión)', async () => {
    const s = setup();
    await s.beat(0, 100);
    const claimed = await s.heartbeats.claimDirty(10);
    await s.beat(0, 200); // llega mientras se vuelca
    await s.heartbeats.ack(claimed);
    expect(s.heartbeats.dirty.size).toBe(1);
  });
  it('sin temario no evalúa la finalización y progreso de un estudiante nuevo es 0', async () => {
    const s = setup();
    await s.beat(0, 600);
    s.outlines.down = true;
    expect(await s.flush.execute()).toEqual({ flushed: 1, completions: 0 });
    s.outlines.down = false;
    const fresh = await s.progress.execute(randomUUID(), s.course.courseId);
    expect(fresh).toMatchObject({ progressPct: 0, completedLessons: 0, courseCompleted: false });
    expect(await code(s.progress.execute(USER, randomUUID()))).toBe('NOT_FOUND');
  });
  it('sin Redis la consulta responde con lo volcado', async () => {
    const s = setup();
    await s.beat(0, 600);
    await s.flush.execute();
    s.heartbeats.down = true;
    expect((await s.progress.execute(USER, s.course.courseId)).completedLessons).toBe(1);
  });
});

describe('PlaybackUseCase: versión en borrador (spec 017, US7)', () => {
  let s: ReturnType<typeof setup>;
  const NEW = 'b'.repeat(32);
  beforeEach(() => {
    s = setup();
    const draft = structuredClone(s.course);
    draft.lessons[0]!.videoUid = NEW;
    draft.lessons.push({ id: randomUUID(), durationSeconds: 60, position: 5, videoUid: NEW });
    s.outlines.drafts.set(s.course.courseId, draft);
  });
  const run = (userId: string, role: 'student' | 'teacher' | 'director', lessonId: string) =>
    s.playback.execute({ userId, role, courseId: s.course.courseId, lessonId });

  it('la dueña y la Dirección reproducen el video del borrador, con el temario fresco', async () => {
    const lesson = s.course.lessons[0]!.id;
    expect((await run(s.course.teacherId, 'teacher', lesson)).url).toContain(NEW);
    expect((await run(randomUUID(), 'director', lesson)).url).toContain(NEW);
    expect(s.outlines.draftCalls.every((c) => c.fresh)).toBe(true);
    // Una clase que solo existe en el borrador.
    const onlyDraft = s.outlines.drafts.get(s.course.courseId)!.lessons[4]!.id;
    expect((await run(s.course.teacherId, 'teacher', onlyDraft)).url).toContain(NEW);
  });

  it('el alumno y otra docente inscrita reciben siempre lo publicado', async () => {
    const lesson = s.course.lessons[0]!.id;
    expect((await run(USER, 'student', lesson)).url).toContain('abcdef1234567890');
    const other = randomUUID();
    s.access.grant(other, s.course.courseId);
    expect((await run(other, 'teacher', lesson)).url).toContain('abcdef1234567890');
    const onlyDraft = s.outlines.drafts.get(s.course.courseId)!.lessons[4]!.id;
    expect(await code(run(USER, 'student', onlyDraft))).toBe('NOT_FOUND');
  });
});

describe('PlaybackUseCase tras una transferencia (spec 017, US3, FR-020, FR-021)', () => {
  it('la docente anterior ya no reproduce aunque la caché sea vieja; la nueva sí; el alumno sigue', async () => {
    const s = setup();
    const lesson = s.course.lessons[0]!.id;
    const before = s.course.teacherId;
    s.outlines.stale.set(s.course.courseId, structuredClone(s.course));
    const NEW = randomUUID();
    s.course.teacherId = NEW;
    const run = (userId: string, role: 'student' | 'teacher') =>
      s.playback.execute({ userId, role, courseId: s.course.courseId, lessonId: lesson });
    expect(['NO_ACCESS', 'NOT_FOUND']).toContain(await code(run(before, 'teacher')));
    expect((await run(NEW, 'teacher')).url).toBeTruthy();
    expect((await run(USER, 'student')).url).toBeTruthy();
  });
});

describe('curso retirado o «Próximamente» (spec 017, US5, FR-026, FR-041)', () => {
  it('quien lo compró sigue viendo, avanzando y completando un curso retirado', async () => {
    const s = setup();
    s.outlines.map.set(s.course.courseId, { ...s.course, status: 'draft' });
    const lesson = s.course.lessons[0]!.id;
    const play = await s.playback.execute({
      userId: USER,
      courseId: s.course.courseId,
      lessonId: lesson,
    });
    expect(play.kind).toBe('file');
    for (let i = 0; i < 3; i++) await s.beat(i, 600);
    expect(await s.flush.execute()).toEqual({ flushed: 3, completions: 1 });
    expect(await s.progress.execute(USER, s.course.courseId)).toMatchObject({
      completedLessons: 3,
      courseCompleted: true,
    });
  });

  it('sin inscripción, un curso retirado o «Próximamente» no se reproduce ni revela su temario', async () => {
    const s = setup();
    const other = randomUUID();
    for (const status of ['draft', 'coming_soon'] as const) {
      s.outlines.map.set(s.course.courseId, { ...s.course, status });
      expect(
        await code(
          s.playback.execute({
            userId: other,
            courseId: s.course.courseId,
            lessonId: s.course.lessons[0]!.id,
          }),
        ),
      ).toBe('NO_ACCESS');
      expect(await code(s.progress.execute(other, s.course.courseId))).toBe('NOT_FOUND');
    }
  });

  it('un curso en revisión o rechazado no se abre ni para quien tiene acceso', async () => {
    const s = setup();
    for (const status of ['in_review', 'rejected'] as const) {
      s.outlines.map.set(s.course.courseId, { ...s.course, status });
      expect(await code(s.beat(0, 10))).toBe('NOT_FOUND');
    }
  });
});
