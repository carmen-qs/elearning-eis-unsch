import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { signStreamBody } from '../../src/infrastructure/captions/webhook-signature.js';
import { PurchaseEventsConsumer } from '../../src/infrastructure/prisma/purchase-events-consumer.js';
import { accessKey } from '../../src/infrastructure/redis/access-store.js';
import { VTT } from '../support/fakes.js';
import { startHarness, WEBHOOK_SECRET, type Harness, type TestUser } from './helpers/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.stop();
});
beforeEach(async () => {
  await h.reset();
  h.clock.offsetMs = 0;
  h.llm.mode = 'ok';
  h.llm.calls = 0;
  h.captions.vtts.clear();
  h.captions.down = false;
  h.videos.clear();
});

const as = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
const TOKEN = 'token-interno-de-prueba';

interface Sse {
  event: string;
  data: Record<string, unknown>;
}
const parseSse = (text: string): Sse[] =>
  text
    .split('\n\n')
    .filter(Boolean)
    .map((block) => {
      const ev = /^event: (.*)$/m.exec(block)?.[1] ?? '';
      const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? '{}') as Record<string, unknown>;
      return { event: ev, data };
    });
const answerOf = (events: Sse[]) =>
  events
    .filter((e) => e.event === 'token')
    .map((e) => e.data['text'])
    .join('');

describe('registro del modelo de embeddings (spec 012)', () => {
  const ingest = async (uid: string) =>
    (
      await request(h.app)
        .post('/internal/ingest')
        .set('X-Internal-Token', TOKEN)
        .send({ videoUid: uid })
    ).body.status as string;
  const modelOf = async (lessonId: string) =>
    (
      await h.db.$queryRawUnsafe<Array<{ embedding_model: string | null }>>(
        `SELECT embedding_model FROM ai.lesson_transcripts WHERE lesson_id = '${lessonId}'::uuid`,
      )
    )[0]?.embedding_model;

  it('guarda el modelo, no recalcula con el mismo y sí recalcula si cambia o falta', async () => {
    const { lessonId, uid } = await lesson();
    expect(await modelOf(lessonId)).toBe('fake-fnv-384');
    expect(await ingest(uid)).toBe('unchanged');
    await h.db.$executeRawUnsafe(
      `UPDATE ai.lesson_transcripts SET embedding_model = 'modelo-anterior' WHERE lesson_id = '${lessonId}'::uuid`,
    );
    expect(await ingest(uid)).toBe('ingested');
    expect(await modelOf(lessonId)).toBe('fake-fnv-384');
    await h.db.$executeRawUnsafe(
      `UPDATE ai.lesson_transcripts SET embedding_model = NULL WHERE lesson_id = '${lessonId}'::uuid`,
    );
    expect(await ingest(uid)).toBe('ingested');
    expect(await modelOf(lessonId)).toBe('fake-fnv-384');
    expect(await ingest(uid)).toBe('unchanged');
  });
});

/** Ingiere una clase por el endpoint interno y devuelve sus ids. */
async function lesson(vtt = VTT) {
  const lessonId = randomUUID();
  const courseId = randomUUID();
  const uid = `vid${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  h.videos.set(uid, { lessonId, courseId });
  h.captions.vtts.set(uid, vtt);
  const res = await request(h.app)
    .post('/internal/ingest')
    .set('X-Internal-Token', TOKEN)
    .send({ videoUid: uid });
  expect(res.body.status).toBe('ingested');
  return { lessonId, courseId, uid };
}
async function enroll(u: TestUser, courseId: string, expiresAt: Date | null = null) {
  await h.redis.xadd(
    'purchase:events',
    '*',
    'type',
    'enrollment.created',
    'occurredAt',
    new Date().toISOString(),
    'requestId',
    'r',
    'payload',
    JSON.stringify({
      userId: u.sub,
      courseId,
      type: 'PAID',
      expiresAt: expiresAt?.toISOString() ?? null,
    }),
  );
  const c = new PurchaseEventsConsumer({
    redis: h.redis.duplicate(),
    db: h.db,
    logger: { info() {}, warn() {}, error() {} },
    consumerName: `c-${randomUUID().slice(0, 4)}`,
    onApplied: async (uid, cid) => void (await h.redis.del(accessKey(uid, cid))),
  });
  await c.runOnce();
  await c.stop();
}
const chat = (u: TestUser, lessonId: string, question: string) =>
  request(h.app).post(`/ai/lessons/${lessonId}/chat`).set(as(u)).send({ question });
const count = async (table: string) =>
  Number(
    (await h.db.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*) AS n FROM ai.${table}`))[0]!
      .n,
  );

describe('GET /health', () => {
  it('comprueba Postgres y Redis', async () => {
    expect((await request(h.app).get('/health')).body).toEqual({
      status: 'ok',
      service: 'ai-assistant',
    });
  });
});

describe('ingesta (US3)', () => {
  it('por webhook firmado de Stream: fragmentos con embedding de 384 dimensiones e índice HNSW; idempotente', async () => {
    const { uid, lessonId } = await lesson();
    expect(await count('transcript_chunks')).toBe(3);
    const dims = await h.db.$queryRawUnsafe<Array<{ d: number }>>(
      `SELECT vector_dims(embedding) AS d FROM ai.transcript_chunks LIMIT 1`,
    );
    expect(dims[0]!.d).toBe(384);
    const idx = await h.db.$queryRawUnsafe<Array<{ indexdef: string }>>(
      `SELECT indexdef FROM pg_indexes WHERE schemaname = 'ai' AND indexname = 'transcript_chunks_embedding_hnsw'`,
    );
    expect(idx[0]!.indexdef).toContain('hnsw');
    const raw = Buffer.from(JSON.stringify({ uid, readyToStream: true }));
    const t = Math.floor(Date.now() / 1000);
    const wh = await request(h.app)
      .post('/ai/webhooks/stream')
      .set('Content-Type', 'application/json')
      .set('Webhook-Signature', signStreamBody(WEBHOOK_SECRET, t, raw))
      .send(raw.toString());
    expect(wh.status).toBe(200);
    expect(wh.body.status).toBe('unchanged');
    expect(await count('transcript_chunks')).toBe(3);
    // VTT distinto: reemplaza
    h.captions.vtts.set(uid, VTT.replace(/quicksort/gi, 'mergesort'));
    const again = await request(h.app)
      .post('/internal/ingest')
      .set('X-Internal-Token', TOKEN)
      .send({ videoUid: uid });
    expect(again.body.status).toBe('ingested');
    expect(await count('transcript_chunks')).toBe(3);
    const texts = await h.db.$queryRawUnsafe<Array<{ text: string }>>(
      `SELECT text FROM ai.transcript_chunks WHERE lesson_id = '${lessonId}'::uuid`,
    );
    expect(texts.some((r) => r.text.includes('mergesort'))).toBe(true);
    expect(texts.some((r) => r.text.includes('Quicksort'))).toBe(false);
  });

  it('webhook sin firma, con firma inválida o vieja: 401 y no ingiere', async () => {
    const uid = 'videoabcdef123456';
    h.videos.set(uid, { lessonId: randomUUID(), courseId: randomUUID() });
    h.captions.vtts.set(uid, VTT);
    const raw = Buffer.from(JSON.stringify({ uid }));
    const t = Math.floor(Date.now() / 1000);
    const post = (sig?: string) =>
      request(h.app)
        .post('/ai/webhooks/stream')
        .set('Content-Type', 'application/json')
        .set(sig ? { 'Webhook-Signature': sig } : {})
        .send(raw.toString());
    expect((await post()).status).toBe(401);
    expect((await post(signStreamBody('otro-secreto', t, raw))).status).toBe(401);
    expect((await post(signStreamBody(WEBHOOK_SECRET, t - 3600, raw))).status).toBe(401);
    expect(await count('transcript_chunks')).toBe(0);
  });

  it('webhook firmado: cuerpo sin uid se ignora; video desconocido; subtítulos pendientes', async () => {
    const t = Math.floor(Date.now() / 1000);
    const send = (obj: object) => {
      const raw = Buffer.from(JSON.stringify(obj));
      return request(h.app)
        .post('/ai/webhooks/stream')
        .set('Content-Type', 'application/json')
        .set('Webhook-Signature', signStreamBody(WEBHOOK_SECRET, t, raw))
        .send(raw.toString());
    };
    expect((await send({ foo: 1 })).body.status).toBe('ignored');
    expect((await send({ uid: 'desconocido1234' })).body.status).toBe('unknown_video');
    h.videos.set('pendiente123456', { lessonId: randomUUID(), courseId: randomUUID() });
    expect((await send({ uid: 'pendiente123456' })).body.status).toBe('pending');
  });

  it('el endpoint interno exige el token y valida la entrada', async () => {
    expect(
      (await request(h.app).post('/internal/ingest').send({ videoUid: 'videoabcdef123456' }))
        .status,
    ).toBe(401);
    expect(
      (
        await request(h.app)
          .post('/internal/ingest')
          .set('X-Internal-Token', 'otro')
          .send({ videoUid: 'videoabcdef123456' })
      ).status,
    ).toBe(401);
    expect(
      (
        await request(h.app)
          .post('/internal/ingest')
          .set('X-Internal-Token', TOKEN)
          .send({ videoUid: 'mal!' })
      ).status,
    ).toBe(400);
  });
});

describe('POST /ai/lessons/{lessonId}/chat (US1)', () => {
  it('SSE: tokens, evento final con citas, mensaje guardado y minuto [mm:ss]', async () => {
    const { lessonId, courseId } = await lesson();
    const s = await h.student();
    await enroll(s, courseId);
    const res = await chat(s, lessonId, '¿Cómo funciona quicksort con el pivote?');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    expect(res.headers['cache-control']).toContain('no-cache');
    const events = parseSse(res.text);
    expect(events.at(-1)?.event).toBe('done');
    expect(answerOf(events)).toMatch(/Según la clase.*\[\d{2}:\d{2}\]/);
    const done = events.at(-1)!.data as {
      citations: Array<{ startSeconds: number; label: string }>;
      cached: boolean;
    };
    expect(done.cached).toBe(false);
    expect(done.citations.length).toBeGreaterThan(0);
    expect(done.citations.every((c) => /^\d{2}:\d{2}$/.test(c.label))).toBe(true);
    expect(await count('chat_messages')).toBe(1);
  });

  it('la misma pregunta se sirve de la caché sin llamar al LLM (también cuenta para el límite)', async () => {
    const { lessonId, courseId } = await lesson();
    const s = await h.student();
    await enroll(s, courseId);
    await chat(s, lessonId, '¿Cómo funciona quicksort con el pivote?');
    expect(h.llm.calls).toBe(1);
    const second = parseSse(
      (await chat(s, lessonId, '  cómo FUNCIONA quicksort con el pivote ')).text,
    );
    expect((second.at(-1)!.data as { cached: boolean }).cached).toBe(true);
    expect(h.llm.calls).toBe(1);
    expect(await h.redis.zcard(`ai:rl:${s.sub}`)).toBe(2);
  });

  it('un tema no tratado se dice sin llamar al LLM', async () => {
    const { lessonId, courseId } = await lesson();
    const s = await h.student();
    await enroll(s, courseId);
    const events = parseSse(
      (await chat(s, lessonId, 'receta del ceviche peruano con cebolla')).text,
    );
    expect(answerOf(events)).toContain('no se trató');
    expect(h.llm.calls).toBe(0);
  });

  it('nunca recupera fragmentos de otra clase', async () => {
    const a = await lesson();
    const b = await lesson(
      `WEBVTT\n\n00:00:00.000 --> 00:01:10.000\nEn la cocina peruana el ceviche lleva limón, cebolla y pescado fresco del mar.\n`,
    );
    const s = await h.student();
    await enroll(s, a.courseId);
    await enroll(s, b.courseId);
    const res = parseSse(
      (await chat(s, a.lessonId, '¿qué lleva el ceviche con limón y pescado?')).text,
    );
    expect(answerOf(res)).toContain('no se trató'); // la respuesta existe solo en la clase B
    const inB = parseSse(
      (await chat(s, b.lessonId, '¿qué lleva el ceviche con limón y pescado?')).text,
    );
    expect(answerOf(inB)).toContain('ceviche');
    expect(h.llm.lastRequest?.user).not.toContain('quicksort');
  });

  it('rechaza sin abrir el flujo: 403 sin acceso/otros roles/vencido, 409 sin transcripción, 400 inválido, 401', async () => {
    const { lessonId, courseId } = await lesson();
    const s = await h.student();
    expect((await chat(s, lessonId, 'quicksort pivote')).status).toBe(403);
    expect((await chat(await h.teacher(), lessonId, 'quicksort pivote')).status).toBe(403);
    expect((await chat(await h.director(), lessonId, 'quicksort pivote')).status).toBe(403);
    const free = await h.student();
    await enroll(free, courseId, new Date(Date.now() + 60_000));
    expect((await chat(free, lessonId, 'quicksort pivote')).status).toBe(200);
    h.clock.offsetMs = 120_000; // el reloj del servicio avanza 2 min: la inscripción vence sin esperar
    expect((await chat(free, lessonId, 'quicksort pivote 2')).status).toBe(403);
    await enroll(s, courseId);
    expect((await chat(s, randomUUID(), 'hola')).body.error.code).toBe('ASSISTANT_NOT_READY');
    expect((await chat(s, lessonId, '')).status).toBe(400);
    expect((await chat(s, lessonId, 'x'.repeat(501))).status).toBe(400);
    expect((await chat(s, 'no-uuid', 'hola')).status).toBe(400);
    expect(
      (await request(h.app).post(`/ai/lessons/${lessonId}/chat`).send({ question: 'hola' })).status,
    ).toBe(401);
    expect(h.llm.calls).toBe(1);
  });
});

describe('límite y resiliencia (US2)', () => {
  it('SC-002: 25 mensajes concurrentes → exactamente 20 pasan y el resto recibe 429 con Retry-After', async () => {
    const { lessonId, courseId } = await lesson();
    const s = await h.student();
    await enroll(s, courseId);
    const rs = await Promise.all(
      Array.from({ length: 25 }, (_, i) => chat(s, lessonId, `quicksort pivote pregunta ${i}`)),
    );
    expect(rs.filter((r) => r.status === 200)).toHaveLength(20);
    const limited = rs.filter((r) => r.status === 429);
    expect(limited).toHaveLength(5);
    expect(Number(limited[0]!.headers['retry-after'])).toBeGreaterThan(0);
    expect(limited[0]!.body.error.code).toBe('RATE_LIMITED');
    expect(limited[0]!.body.error.message).toContain('20 mensajes por hora');
    // otro estudiante no se ve afectado
    const other = await h.student();
    await enroll(other, courseId);
    expect((await chat(other, lessonId, 'quicksort pivote')).status).toBe(200);
  });

  it('si el LLM falla, el flujo termina con un evento error en español y las demás rutas siguen', async () => {
    const { lessonId, courseId } = await lesson();
    const s = await h.student();
    await enroll(s, courseId);
    h.llm.mode = 'fail';
    const events = parseSse((await chat(s, lessonId, 'quicksort pivote')).text);
    expect(events.at(-1)).toEqual({
      event: 'error',
      data: {
        code: 'ASSISTANT_UNAVAILABLE',
        message: expect.stringContaining(
          'puedes seguir viendo la clase'.replace('puedes', 'Puedes'),
        ),
      },
    });
    expect(await count('chat_messages')).toBe(0);
    expect((await request(h.app).get('/health')).status).toBe(200);
    h.llm.mode = 'ok';
    expect(parseSse((await chat(s, lessonId, 'quicksort pivote')).text).at(-1)?.event).toBe('done');
  });

  it('T015: con el proveedor limitando (429) el chat responde 200 con el aviso y, al recuperarse, funciona', async () => {
    const { lessonId, courseId } = await lesson();
    const s = await h.student();
    await enroll(s, courseId);
    h.llm.mode = 'rate-limit';
    const res = await chat(s, lessonId, 'quicksort pivote');
    expect(res.status).toBe(200);
    expect(parseSse(res.text).at(-1)).toMatchObject({
      event: 'error',
      data: { code: 'ASSISTANT_UNAVAILABLE' },
    });
    expect((await request(h.app).get('/health')).status).toBe(200);
    h.llm.mode = 'ok';
    expect(parseSse((await chat(s, lessonId, 'quicksort pivote')).text).at(-1)?.event).toBe('done');
  });

  it('un LLM que no responde se corta por tiempo agotado', async () => {
    const { lessonId, courseId } = await lesson();
    const s = await h.student();
    await enroll(s, courseId);
    h.llm.mode = 'hang';
    const t0 = Date.now();
    const events = parseSse((await chat(s, lessonId, 'quicksort pivote')).text);
    expect(events.at(-1)?.event).toBe('error');
    expect(Date.now() - t0).toBeLessThan(3_000);
  });
});
