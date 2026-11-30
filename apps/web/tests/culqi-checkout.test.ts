import { describe, expect, it, vi } from 'vitest';
import {
  CULQI_SCRIPT_URL,
  loadCulqiScript,
  runThreeDs,
  openCulqiCheckout,
  resetCulqiScriptForTests,
  type CulqiCheckoutCtor,
} from '../src/lib/culqi-checkout';

/** Doble del constructor `CulqiCheckout` de Culqi: guarda la configuración y dispara el callback. */
interface FakeInstance {
  culqi: (() => void) | undefined;
  token: { id: string } | undefined;
  error: { user_message?: string } | undefined;
  close: ReturnType<typeof vi.fn>;
  open: ReturnType<typeof vi.fn>;
  publicKey: string;
  config: Record<string, unknown>;
}

function fakeCulqi(behavior: (inst: FakeInstance) => void) {
  const created: FakeInstance[] = [];
  class Impl implements FakeInstance {
    culqi: (() => void) | undefined;
    token: { id: string } | undefined;
    error: { user_message?: string } | undefined;
    close = vi.fn();
    open = vi.fn((): void => behavior(this));
    constructor(
      public publicKey: string,
      public config: Record<string, unknown>,
    ) {
      created.push(this);
    }
  }
  return { ctor: Impl as unknown as CulqiCheckoutCtor, created };
}

describe('openCulqiCheckout', () => {
  const base = {
    publicKey: 'pk_test_marcador',
    amountCents: 9_900,
    email: 'a@b.pe',
    title: 'Curso',
  };

  it('configura solo tarjeta y Yape, en soles, con el monto en céntimos y solo la llave pública', async () => {
    const f = fakeCulqi((i) => {
      i.token = { id: 'tkn_test_1' };
      i.culqi?.();
    });
    await openCulqiCheckout({ ...base, ctor: f.ctor });
    const inst = f.created[0]!;
    expect(inst.publicKey).toBe('pk_test_marcador');
    expect(inst.config).toMatchObject({
      settings: { title: 'Curso', currency: 'PEN', amount: 9_900 },
      client: { email: 'a@b.pe' },
      options: {
        lang: 'es',
        modal: true,
        paymentMethods: {
          tarjeta: true,
          yape: true,
          billetera: false,
          bancaMovil: false,
          agente: false,
          cuotealo: false,
        },
      },
    });
    expect(JSON.stringify(inst.config)).not.toMatch(/sk_/);
  });

  it('con token devuelve solo su id y cierra el formulario', async () => {
    const f = fakeCulqi((i) => {
      i.token = { id: 'tkn_test_1' };
      i.culqi?.();
    });
    const r = await openCulqiCheckout({ ...base, ctor: f.ctor });
    expect(r).toEqual({ kind: 'token', token: 'tkn_test_1' });
    expect(f.created[0]!.close).toHaveBeenCalledOnce();
  });

  it('un token de Yape (ype_) se trata igual', async () => {
    const f = fakeCulqi((i) => {
      i.token = { id: 'ype_test_9' };
      i.culqi?.();
    });
    expect(await openCulqiCheckout({ ...base, ctor: f.ctor })).toEqual({
      kind: 'token',
      token: 'ype_test_9',
    });
  });

  it('un error de Culqi devuelve un mensaje en español y no un token', async () => {
    const f = fakeCulqi((i) => {
      i.error = { user_message: 'El número de tarjeta no es válido.' };
      i.culqi?.();
    });
    expect(await openCulqiCheckout({ ...base, ctor: f.ctor })).toEqual({
      kind: 'error',
      message: 'El número de tarjeta no es válido.',
    });
  });

  it('sin mensaje de Culqi usa uno genérico en español', async () => {
    const f = fakeCulqi((i) => {
      i.error = {};
      i.culqi?.();
    });
    const r = await openCulqiCheckout({ ...base, ctor: f.ctor });
    expect(r).toMatchObject({ kind: 'error' });
    expect((r as { message: string }).message).toMatch(/pago|tarjeta/i);
  });

  it('si ya hay un formulario abierto, abrir otro cierra el anterior (nunca quedan dos apilados)', async () => {
    const f = fakeCulqi(() => undefined); // nadie paga: queda abierto
    void openCulqiCheckout({ ...base, ctor: f.ctor });
    void openCulqiCheckout({ ...base, ctor: f.ctor });
    expect(f.created).toHaveLength(2);
    expect(f.created[0]!.close).toHaveBeenCalledOnce();
    expect(f.created[1]!.close).not.toHaveBeenCalled();
  });

  it('un callback sin token ni error (p. ej. una orden) se ignora y espera el siguiente', async () => {
    const f = fakeCulqi((i) => {
      i.culqi?.(); // evento sin token
      i.token = { id: 'tkn_test_2' };
      i.culqi?.();
    });
    expect(await openCulqiCheckout({ ...base, ctor: f.ctor })).toEqual({
      kind: 'token',
      token: 'tkn_test_2',
    });
  });
});

describe('loadCulqiScript', () => {
  function fakeDoc() {
    const appended: Array<{ src: string; onload?: () => void; onerror?: () => void }> = [];
    return {
      appended,
      doc: {
        createElement: () => ({}) as { src: string; onload?: () => void; onerror?: () => void },
        head: { appendChild: (el: (typeof appended)[number]) => appended.push(el) },
      },
    };
  }

  it('inyecta el script oficial una sola vez aunque se pida dos veces', async () => {
    resetCulqiScriptForTests();
    const d = fakeDoc();
    const a = loadCulqiScript(d.doc as never);
    const b = loadCulqiScript(d.doc as never);
    expect(d.appended).toHaveLength(1);
    expect(d.appended[0]!.src).toBe(CULQI_SCRIPT_URL);
    expect(CULQI_SCRIPT_URL).toBe('https://js.culqi.com/checkout-js');
    d.appended[0]!.onload?.();
    await Promise.all([a, b]);
  });

  it('si falla la carga rechaza con un mensaje en español y permite reintentar', async () => {
    resetCulqiScriptForTests();
    const d = fakeDoc();
    const p = loadCulqiScript(d.doc as never);
    d.appended[0]!.onerror?.();
    await expect(p).rejects.toThrow(/formulario de pago/i);
    const again = loadCulqiScript(d.doc as never);
    expect(d.appended).toHaveLength(2);
    d.appended[1]!.onload?.();
    await again;
  });
});

describe('runThreeDs (Culqi3DS, flujo de las demos oficiales de Culqi)', () => {
  function fakeEnv(opts: { reply?: unknown; deviceId?: string } = {}) {
    const listeners: Array<(e: { origin: string; data: unknown }) => void> = [];
    const calls: string[] = [];
    const culqi3ds = {
      options: undefined as unknown,
      settings: undefined as unknown,
      publicKey: '',
      generateDevice: async () => opts.deviceId ?? 'dev_1',
      initAuthentication: (tokenId: string) => {
        calls.push(`init:${tokenId}`);
        // El modal del banco responde por postMessage, mismo origen.
        queueMicrotask(() =>
          listeners.forEach((l) => l({ origin: 'https://eis.test', data: opts.reply })),
        );
      },
      reset: () => calls.push('reset'),
    };
    const win = {
      location: { origin: 'https://eis.test' },
      addEventListener: (_t: string, l: (typeof listeners)[number]) => listeners.push(l),
      removeEventListener: (_t: string, l: (typeof listeners)[number]) => {
        listeners.splice(listeners.indexOf(l), 1);
      },
    };
    return { culqi3ds, win, calls, listeners };
  }

  const input = {
    publicKey: 'pk_test_marcador',
    token: 'tkn_test_1',
    email: 'a@b.pe',
    amountCents: 9_900,
  };

  it('configura, inicia con el id del token y devuelve parameters3DS + deviceId sin tocarlos', async () => {
    const e = fakeEnv({ reply: { parameters3DS: { eci: '05', cavv: 'x' } }, deviceId: 'dev_9' });
    const r = await runThreeDs({ ...input, culqi3ds: e.culqi3ds as never, win: e.win as never });
    expect(r).toEqual({ kind: 'ok', parameters3DS: { eci: '05', cavv: 'x' }, deviceId: 'dev_9' });
    expect(e.culqi3ds.publicKey).toBe('pk_test_marcador');
    expect(e.culqi3ds.settings).toMatchObject({
      charge: { totalAmount: 9_900, returnUrl: 'https://eis.test' },
      card: { email: 'a@b.pe' },
    });
    expect(e.calls).toEqual(['init:tkn_test_1', 'reset']);
    expect(e.listeners).toHaveLength(0); // sin fugas del listener
  });

  it('si el banco falla o el usuario cancela devuelve un error en español', async () => {
    const e = fakeEnv({ reply: { error: { merchant_message: 'detalle interno' } } });
    const r = await runThreeDs({ ...input, culqi3ds: e.culqi3ds as never, win: e.win as never });
    expect(r.kind).toBe('error');
    expect((r as { message: string }).message).toMatch(/banco|verificación/i);
    expect((r as { message: string }).message).not.toMatch(/interno/);
  });

  it('ignora mensajes de otro origen (solo el modal de la misma página)', async () => {
    const e = fakeEnv({ reply: { parameters3DS: { eci: '05' } } });
    // Un mensaje ajeno llega antes que el real: no debe resolver el flujo.
    const p = runThreeDs({ ...input, culqi3ds: e.culqi3ds as never, win: e.win as never });
    e.listeners.forEach((l) =>
      l({ origin: 'https://malo.test', data: { parameters3DS: { eci: 'X' } } }),
    );
    expect(await p).toEqual({ kind: 'ok', parameters3DS: { eci: '05' }, deviceId: 'dev_1' });
  });
});
