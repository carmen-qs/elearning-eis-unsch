/**
 * Puente con el Checkout Custom de Culqi (https://js.culqi.com/checkout-js, no el v4 obsoleto).
 * El navegador solo usa la llave pública: los datos de la tarjeta o de Yape los captura el formulario
 * seguro de Culqi y a nuestros servidores solo llega el id del token (tkn_… o ype_…).
 */

export const CULQI_SCRIPT_URL = 'https://js.culqi.com/checkout-js';

export interface CulqiCheckoutInstance {
  /** Culqi lo invoca cuando hay un token, una orden o un error. */
  culqi: (() => void) | undefined;
  token?: { id?: string } | undefined;
  error?: { user_message?: string; merchant_message?: string } | undefined;
  open(): void;
  close(): void;
}
export type CulqiCheckoutCtor = new (
  publicKey: string,
  config: Record<string, unknown>,
) => CulqiCheckoutInstance;

declare global {
  interface Window {
    CulqiCheckout?: CulqiCheckoutCtor;
  }
}

export type CulqiOutcome = { kind: 'token'; token: string } | { kind: 'error'; message: string };

const LOAD_ERROR =
  'No pudimos cargar el formulario de pago. Revisa tu conexión e inténtalo de nuevo.';
const GENERIC_ERROR =
  'No pudimos procesar los datos de tu tarjeta o Yape. Revísalos e inténtalo de nuevo.';

type ScriptDoc = {
  createElement(tag: 'script'): {
    src: string;
    async?: boolean;
    onload?: () => void;
    onerror?: () => void;
  };
  head: { appendChild(el: unknown): unknown };
};

let loading: Promise<void> | null = null;

/** Carga el script de Culqi una sola vez; si falla, la siguiente llamada vuelve a intentarlo. */
export function loadCulqiScript(doc: ScriptDoc = document as unknown as ScriptDoc): Promise<void> {
  if (loading) return loading;
  loading = new Promise<void>((resolve, reject) => {
    const el = doc.createElement('script');
    el.src = CULQI_SCRIPT_URL;
    el.async = true;
    el.onload = () => resolve();
    el.onerror = () => {
      loading = null;
      reject(new Error(LOAD_ERROR));
    };
    doc.head.appendChild(el);
  });
  return loading;
}

export const resetCulqiScriptForTests = () => {
  loading = null;
};

export interface OpenCheckoutInput {
  publicKey: string;
  /** Monto a mostrar, en céntimos (el servidor cobra el suyo: este valor no decide el cargo). */
  amountCents: number;
  email: string;
  title: string;
  /** Constructor de Culqi; por defecto `window.CulqiCheckout`. */
  ctor?: CulqiCheckoutCtor | undefined;
}

/** Formulario abierto ahora mismo: se cierra antes de abrir otro (dos clics seguidos no apilan formularios). */
let openInstance: CulqiCheckoutInstance | null = null;

/**
 * Abre el formulario de Culqi (tarjeta y Yape) y resuelve con el id del token o con un error en
 * español. Si la persona cierra el formulario sin pagar no se resuelve nada: no hay estado colgado
 * porque el botón de pago sigue disponible.
 */
export function openCulqiCheckout(input: OpenCheckoutInput): Promise<CulqiOutcome> {
  const Ctor = input.ctor ?? (typeof window === 'undefined' ? undefined : window.CulqiCheckout);
  if (!Ctor) return Promise.resolve({ kind: 'error', message: LOAD_ERROR });
  return new Promise<CulqiOutcome>((resolve) => {
    const checkout = new Ctor(input.publicKey, {
      settings: { title: input.title, currency: 'PEN', amount: input.amountCents },
      client: { email: input.email },
      options: {
        lang: 'es',
        modal: true,
        // Sin órdenes: solo tarjeta y Yape (la API de cargos directa).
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
    try {
      openInstance?.close();
    } catch {
      /* ya estaba cerrado */
    }
    openInstance = checkout;
    checkout.culqi = () => {
      const id = checkout.token?.id;
      if (id) {
        checkout.close();
        resolve({ kind: 'token', token: id });
      } else if (checkout.error) {
        resolve({ kind: 'error', message: checkout.error.user_message || GENERIC_ERROR });
      }
      // Cualquier otro evento (p. ej. una orden) se ignora: aquí no se usan órdenes.
    };
    checkout.open();
  });
}

// ------------------------------------------------------------------ 3DS (Culqi3DS)

export const CULQI_3DS_SCRIPT_URL = 'https://3ds.culqi.com';

export interface Culqi3DSApi {
  publicKey: string;
  options: unknown;
  settings: unknown;
  generateDevice(): Promise<string>;
  initAuthentication(tokenId: string): void;
  reset(): void;
}

declare global {
  interface Window {
    Culqi3DS?: Culqi3DSApi;
  }
}

const THREE_DS_ERROR =
  'No se pudo completar la verificación con tu banco. No se te cobró; inténtalo de nuevo.';

type MessageWin = {
  location: { origin: string };
  addEventListener(type: 'message', l: (e: { origin: string; data: unknown }) => void): void;
  removeEventListener(type: 'message', l: (e: { origin: string; data: unknown }) => void): void;
};

let loading3ds: Promise<void> | null = null;
export function loadCulqi3dsScript(
  doc: ScriptDoc = document as unknown as ScriptDoc,
): Promise<void> {
  if (loading3ds) return loading3ds;
  loading3ds = new Promise<void>((resolve, reject) => {
    const el = doc.createElement('script');
    el.src = CULQI_3DS_SCRIPT_URL;
    el.async = true;
    el.onload = () => resolve();
    el.onerror = () => {
      loading3ds = null;
      reject(new Error(THREE_DS_ERROR));
    };
    doc.head.appendChild(el);
  });
  return loading3ds;
}

export type ThreeDsOutcome =
  | { kind: 'ok'; parameters3DS: Record<string, unknown>; deviceId: string }
  | { kind: 'error'; message: string };

export interface RunThreeDsInput {
  publicKey: string;
  /** El MISMO token del pago: Culqi lo reutiliza para el reenvío con la autenticación. */
  token: string;
  email: string;
  amountCents: number;
  culqi3ds?: Culqi3DSApi | undefined;
  win?: MessageWin | undefined;
}

/**
 * Autenticación 3DS siguiendo las demos oficiales de Culqi: se configura Culqi3DS, se inicia con el id del
 * token y el modal del banco responde por `postMessage` (mismo origen) con `parameters3DS` o con un error.
 * Los parámetros se devuelven sin tocar para reenviarlos al servidor.
 */
export async function runThreeDs(input: RunThreeDsInput): Promise<ThreeDsOutcome> {
  const api = input.culqi3ds ?? (typeof window === 'undefined' ? undefined : window.Culqi3DS);
  const win =
    input.win ?? (typeof window === 'undefined' ? undefined : (window as unknown as MessageWin));
  if (!api || !win) return { kind: 'error', message: THREE_DS_ERROR };
  api.publicKey = input.publicKey;
  api.options = { showModal: true, showLoading: true, showIcon: true };
  api.settings = {
    charge: { totalAmount: input.amountCents, returnUrl: win.location.origin },
    card: { email: input.email },
  };
  let deviceId = '';
  try {
    deviceId = await api.generateDevice();
  } catch {
    deviceId = ''; // el antifraude es opcional: no bloquea el pago
  }
  return new Promise<ThreeDsOutcome>((resolve) => {
    const onMessage = (e: { origin: string; data: unknown }) => {
      if (e.origin !== win.location.origin) return; // solo el modal de esta misma página
      const data = (e.data ?? {}) as { parameters3DS?: unknown; error?: unknown };
      if (data.parameters3DS && typeof data.parameters3DS === 'object') {
        win.removeEventListener('message', onMessage);
        api.reset();
        resolve({
          kind: 'ok',
          parameters3DS: data.parameters3DS as Record<string, unknown>,
          deviceId,
        });
      } else if (data.error) {
        win.removeEventListener('message', onMessage);
        api.reset();
        resolve({ kind: 'error', message: THREE_DS_ERROR });
      }
    };
    win.addEventListener('message', onMessage);
    api.initAuthentication(input.token);
  });
}
