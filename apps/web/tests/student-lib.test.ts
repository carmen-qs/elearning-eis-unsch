import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import { isNotCoveredAnswer, splitCitations } from '../src/lib/citations';
import {
  reduce,
  retryAfterRejection,
  testCardToken,
  type CheckoutState,
  type PurchaseView,
} from '../src/lib/checkout-state';
import { parseSse, readSse } from '../src/lib/sse';

describe('parseSse', () => {
  it('parsea eventos completos y devuelve el resto sin terminar', () => {
    const r = parseSse('event: token\ndata: {"text":"Hola "}\n\nevent: token\ndata: {"text":"mun');
    expect(r.events).toEqual([{ event: 'token', data: { text: 'Hola ' } }]);
    expect(r.rest).toBe('event: token\ndata: {"text":"mun');
  });
  it('tolera CRLF, comentarios, data no JSON, multilínea y bloques sin event', () => {
    const r = parseSse(
      ': keep-alive\r\n\r\nevent: done\r\ndata: {"cached":false}\r\n\r\ndata: texto plano\n\ndata: a\ndata: b\n\n',
    );
    expect(r.events).toEqual([
      { event: 'done', data: { cached: false } },
      { event: 'message', data: 'texto plano' },
      { event: 'message', data: 'a\nb' },
    ]);
  });
  it('readSse entrega cada evento apenas llega, aunque los trozos corten un evento', async () => {
    const enc = new TextEncoder();
    const chunks = [
      'event: token\ndata: {"te',
      'xt":"A"}\n\nevent: tok',
      'en\ndata: {"text":"B"}\n\nevent: done\ndata: {"cited":1}\n\n',
    ];
    const seen: string[] = [];
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (const ch of chunks) c.enqueue(enc.encode(ch));
        c.close();
      },
    });
    for await (const e of readSse(stream)) seen.push(`${e.event}:${JSON.stringify(e.data)}`);
    expect(seen).toEqual(['token:{"text":"A"}', 'token:{"text":"B"}', 'done:{"cited":1}']);
  });
  it('un evento final sin línea en blanco también se entrega', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode('event: done\ndata: {"ok":true}'));
        c.close();
      },
    });
    const out = [];
    for await (const e of readSse(stream)) out.push(e);
    expect(out).toEqual([{ event: 'done', data: { ok: true } }]);
  });
});

describe('splitCitations', () => {
  it('separa texto y citas [mm:ss] con sus segundos', () => {
    expect(splitCitations('Según la clase [02:05] y luego [12:30].')).toEqual([
      { type: 'text', value: 'Según la clase ' },
      { type: 'cite', label: '02:05', seconds: 125 },
      { type: 'text', value: ' y luego ' },
      { type: 'cite', label: '12:30', seconds: 750 },
      { type: 'text', value: '.' },
    ]);
  });
  it('con una lista de minutos válidos, solo esos se enlazan; el resto queda como texto', () => {
    expect(splitCitations('Dice [02:05] y también [59:59].', [125])).toEqual([
      { type: 'text', value: 'Dice ' },
      { type: 'cite', label: '02:05', seconds: 125 },
      { type: 'text', value: ' y también [59:59].' },
    ]);
    // sin lista (la respuesta aún llega) se enlazan todas
    expect(splitCitations('[59:59]')).toEqual([{ type: 'cite', label: '59:59', seconds: 3599 }]);
    // lista vacía: ninguna es válida
    expect(splitCitations('[02:05]', [])).toEqual([{ type: 'text', value: '[02:05]' }]);
  });
  it('también reconoce 【mm:ss】, los corchetes que usan algunos modelos', () => {
    expect(splitCitations('Según la clase【02:05】.')).toEqual([
      { type: 'text', value: 'Según la clase' },
      { type: 'cite', label: '02:05', seconds: 125 },
      { type: 'text', value: '.' },
    ]);
  });
  it('enlaza 【00:00】 (minuto cero) cuando el servidor lo confirmó, sin dejar los corchetes en el texto', () => {
    const segs = splitCitations('…código de un estudiante)【00:00】.', [0]);
    expect(segs).toEqual([
      { type: 'text', value: '…código de un estudiante)' },
      { type: 'cite', label: '00:00', seconds: 0 },
      { type: 'text', value: '.' },
    ]);
    expect(JSON.stringify(segs)).not.toContain('【');
  });
  it('minutos largos, sin citas y falsos positivos', () => {
    expect(splitCitations('[62:05]')).toEqual([{ type: 'cite', label: '62:05', seconds: 3725 }]);
    expect(splitCitations('sin citas')).toEqual([{ type: 'text', value: 'sin citas' }]);
    expect(splitCitations('[2:75] [ab:cd] [12:3]')).toEqual([
      { type: 'text', value: '[2:75] [ab:cd] [12:3]' },
    ]);
    expect(splitCitations('')).toEqual([]);
  });
});

describe('checkout-state', () => {
  let n = 0;
  const key = () => `k${++n}`;
  const purchase = (
    status: PurchaseView['status'],
    extra: Partial<PurchaseView> = {},
  ): PurchaseView => ({ id: 'p1', status, amountCents: 100, rejectReason: null, ...extra });
  const api = (status: number, code: string, message = 'msg', retry?: number) =>
    new ApiError(message, status, code, undefined, retry);

  it('un doble clic no cambia la clave ni el estado', () => {
    const s0: CheckoutState = { phase: 'idle', key: 'k0' };
    const s1 = reduce(s0, { type: 'submit' }, key);
    const s2 = reduce(s1, { type: 'submit' }, key);
    expect(s1).toEqual({ phase: 'paying', key: 'k0' });
    expect(s2).toBe(s1);
  });
  it('éxito, pendiente y resolución', () => {
    const paying: CheckoutState = { phase: 'paying', key: 'k0' };
    expect(reduce(paying, { type: 'success', purchase: purchase('PAID') }, key)).toEqual({
      phase: 'paid',
      purchaseId: 'p1',
    });
    const pending = reduce(paying, { type: 'pending', purchase: purchase('PENDING') }, key);
    expect(pending).toEqual({ phase: 'pending', key: 'k0', purchaseId: 'p1' });
    expect(reduce(pending, { type: 'resolved', purchase: purchase('PENDING') }, key)).toBe(pending);
    expect(reduce(pending, { type: 'resolved', purchase: purchase('PAID') }, key)).toEqual({
      phase: 'paid',
      purchaseId: 'p1',
    });
    expect(
      reduce(
        pending,
        {
          type: 'resolved',
          purchase: purchase('REJECTED', { rejectReason: 'Fondos insuficientes' }),
        },
        key,
      ),
    ).toEqual({ phase: 'rejected', message: 'Fondos insuficientes' });
    expect(reduce(pending, { type: 'resolved', purchase: purchase('EXPIRED') }, key)).toMatchObject(
      { phase: 'rejected' },
    );
  });
  it('3DS: el pago pasa a "verificando con el banco" y de ahí a pagado, rechazado o error', () => {
    const paying: CheckoutState = { phase: 'paying', key: 'k0' };
    const v = reduce(paying, { type: 'three_ds', purchase: purchase('PENDING') }, key);
    expect(v).toEqual({ phase: 'verifying3ds', key: 'k0', purchaseId: 'p1' });
    // un segundo evento o un doble clic no lo cambian
    expect(reduce(v, { type: 'submit' }, key)).toBe(v);
    expect(reduce(v, { type: 'success', purchase: purchase('PAID') }, key)).toEqual({
      phase: 'paid',
      purchaseId: 'p1',
    });
    expect(
      reduce(
        v,
        { type: 'failure', error: api(402, 'PAYMENT_REJECTED', 'Tu banco no aprobó') },
        key,
      ),
    ).toEqual({ phase: 'rejected', message: 'Tu banco no aprobó' });
    expect(reduce(v, { type: 'pending', purchase: purchase('PENDING') }, key)).toEqual({
      phase: 'pending',
      key: 'k0',
      purchaseId: 'p1',
    });
    // no se entra a 3DS desde otro estado
    expect(
      reduce(
        { phase: 'idle', key: 'k0' },
        { type: 'three_ds', purchase: purchase('PENDING') },
        key,
      ),
    ).toEqual({
      phase: 'idle',
      key: 'k0',
    });
  });
  it('un error sin resultado de cobro conserva la clave (reintento seguro); 429 informa la espera', () => {
    const paying: CheckoutState = { phase: 'paying', key: 'k0' };
    const err = reduce(
      paying,
      { type: 'failure', error: api(503, 'SERVICE_UNAVAILABLE', 'No disponible') },
      key,
    );
    expect(err).toEqual({
      phase: 'error',
      key: 'k0',
      message: 'No disponible',
      retryAfterSeconds: undefined,
    });
    expect(reduce(err, { type: 'submit' }, key)).toEqual({ phase: 'paying', key: 'k0' });
    expect(
      reduce(paying, { type: 'failure', error: api(429, 'RATE_LIMITED', 'Espera', 300) }, key),
    ).toMatchObject({ phase: 'error', retryAfterSeconds: 300 });
    expect(reduce(paying, { type: 'failure', error: new TypeError('x') }, key)).toMatchObject({
      phase: 'error',
      key: 'k0',
    });
  });
  it('rechazo y ya inscrito son estados finales; tras un rechazo el siguiente intento usa otra clave', () => {
    const paying: CheckoutState = { phase: 'paying', key: 'k0' };
    expect(
      reduce(
        paying,
        { type: 'failure', error: api(402, 'PAYMENT_REJECTED', 'Tu pago fue rechazado') },
        key,
      ),
    ).toEqual({ phase: 'rejected', message: 'Tu pago fue rechazado' });
    expect(
      reduce(
        paying,
        { type: 'failure', error: api(409, 'ALREADY_ENROLLED', 'Ya estás inscrito') },
        key,
      ),
    ).toEqual({ phase: 'already', message: 'Ya estás inscrito' });
    const next = retryAfterRejection(key);
    expect(next.phase).toBe('idle');
    expect((next as { key: string }).key).not.toBe('k0');
  });
  it('tarjetas de prueba', () => {
    expect(testCardToken('4111 1111 1111 1111')).toBe('tok_ok');
    expect(testCardToken('4000000000000002')).toBe('tok_declined');
    expect(testCardToken('4000 0000 0000 0036')).toBe('tok_timeout');
    expect(testCardToken('1234 5678 9012 3456')).toBeNull();
  });
});

// research R-010: la respuesta fija «no se trató» se muestra como aviso (DA-008).
describe('isNotCoveredAnswer', () => {
  it('reconoce el texto fijo del servicio y la versión corta del gateway simulado', () => {
    expect(
      isNotCoveredAnswer(
        'Ese tema no se trató en esta clase. Prueba reformular la pregunta o revisa otras clases del curso.',
      ),
    ).toBe(true);
    expect(isNotCoveredAnswer('Ese tema no se trató en esta clase.')).toBe(true);
  });
  it('tolera espacios y comillas alrededor', () => {
    expect(isNotCoveredAnswer('  «Ese tema no se trató en esta clase.»  ')).toBe(true);
    expect(isNotCoveredAnswer('"Ese tema no se trató en esta clase"')).toBe(true);
  });
  it('rechaza respuestas normales que solo mencionan la frase en medio', () => {
    expect(isNotCoveredAnswer('Según la clase [02:05], ese tema no se trató en esta clase.')).toBe(
      false,
    );
    expect(isNotCoveredAnswer('')).toBe(false);
  });
});
