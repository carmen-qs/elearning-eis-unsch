'use client';

import Link from 'next/link';
import { useCallback, useEffect, useReducer, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import {
  reduce,
  retryAfterRejection,
  TEST_CARDS,
  testCardToken,
  type CheckoutState,
} from '@/lib/checkout-state';
import {
  loadCulqi3dsScript,
  loadCulqiScript,
  openCulqiCheckout,
  runThreeDs,
} from '@/lib/culqi-checkout';
import { formatDate, formatPrice } from '@/lib/format';
import type { PurchaseResult, Quote } from '@/lib/purchase';
import type { CourseSummary } from '@/lib/types';
import { priceLabel } from './CourseCard';
import { Alert, Button, Field, PageTitle, secondaryButtonClass } from './ui';

const newKey = () => crypto.randomUUID();
const POLL_MS = 3_000;
const POLL_MAX = 40; // ≈ 2 min

type Action = Parameters<typeof reduce>[1] | { type: 'reset' };

export function Checkout({ course }: { course: CourseSummary }) {
  const { authedApi, user } = useAuth();
  const free = course.modality === 'free_limited';
  const [state, dispatch] = useReducer(
    (s: CheckoutState, a: Action): CheckoutState =>
      a.type === 'reset' ? retryAfterRejection(newKey) : reduce(s, a, newKey),
    { phase: 'idle', key: '' } as CheckoutState,
  );
  // La clave se crea en el cliente (no en el render del servidor) y se conserva mientras el intento no termine.
  useEffect(() => {
    if (state.phase === 'idle' && state.key === '') dispatch({ type: 'reset' });
  }, [state]);

  const [email, setEmail] = useState(user?.email ?? '');
  const [card, setCard] = useState<string>(TEST_CARDS[0].number);
  const [coupon, setCoupon] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [couponMsg, setCouponMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [freeResult, setFreeResult] = useState<{ expiresAt: string | null } | null>(null);
  const [freeError, setFreeError] = useState('');
  // Pasarela activa: la define el servidor (PAYMENT_GATEWAY). La llave pública de Culqi no es secreta.
  const [gw, setGw] = useState<{ gateway: 'culqi' | 'fake'; publicKey: string | null } | null>(
    null,
  );
  const [gwError, setGwError] = useState('');
  // Evita abrir dos formularios de Culqi con clics casi simultáneos (la carga del script es asíncrona).
  const opening = useRef(false);

  useEffect(() => {
    if (user?.email) setEmail((e) => e || user.email);
  }, [user]);

  useEffect(() => {
    if (free) return;
    let alive = true;
    authedApi<{ gateway: 'culqi' | 'fake'; publicKey: string | null }>(
      '/api/purchase/purchases/config',
    )
      .then((c) => alive && setGw(c))
      .catch(() => alive && setGwError('No pudimos preparar el pago. Recarga la página.'));
    return () => {
      alive = false;
    };
  }, [free, authedApi]);

  async function applyCoupon(e: FormEvent) {
    e.preventDefault();
    setCouponMsg(null);
    if (!coupon.trim()) {
      setQuote(null);
      return;
    }
    try {
      const q = await authedApi<Quote>('/api/purchase/purchases/quote', {
        method: 'POST',
        json: { courseSlug: course.slug, couponCode: coupon.trim() },
      });
      setQuote(q);
      setCouponMsg({ kind: 'ok', text: `Cupón aplicado: ${q.discountPct} % de descuento.` });
    } catch (err) {
      setQuote(null);
      setCouponMsg({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'No pudimos validar el cupón.',
      });
    }
  }

  /**
   * Envía el token de pago al servidor (la tarjeta nunca pasa por aquí). Si el banco pide 3DS, completa la
   * autenticación y reenvía el MISMO token con lo que devolvió Culqi3DS (una sola vez).
   */
  async function submitToken(token: string, key: string) {
    dispatch({ type: 'submit' });
    try {
      const res = await authedApi<PurchaseResult>('/api/purchase/purchases', {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        json: {
          courseSlug: course.slug,
          paymentToken: token,
          email,
          ...(quote ? { couponCode: coupon.trim() } : {}),
        },
      });
      if (res.action?.type === 'three_ds' && gw?.publicKey) {
        dispatch({ type: 'three_ds', purchase: res.purchase });
        await completeThreeDs(res.purchase.id, token, gw.publicKey);
        return;
      }
      dispatch(
        res.purchase.status === 'PAID'
          ? { type: 'success', purchase: res.purchase }
          : { type: 'pending', purchase: res.purchase },
      );
    } catch (err) {
      dispatch({ type: 'failure', error: err });
    }
  }

  async function completeThreeDs(purchaseId: string, token: string, publicKey: string) {
    try {
      await loadCulqi3dsScript();
      const out = await runThreeDs({
        publicKey,
        token,
        email,
        amountCents: quote?.amountCents ?? course.priceCents ?? 0,
      });
      if (out.kind === 'error') {
        dispatch({ type: 'failure', error: new ApiError(out.message, 402, 'PAYMENT_REJECTED') });
        return;
      }
      const res = await authedApi<PurchaseResult>(`/api/purchase/purchases/${purchaseId}/3ds`, {
        method: 'POST',
        json: {
          paymentToken: token,
          email,
          parameters3DS: out.parameters3DS,
          ...(out.deviceId ? { deviceId: out.deviceId } : {}),
        },
      });
      dispatch(
        res.purchase.status === 'PAID'
          ? { type: 'success', purchase: res.purchase }
          : { type: 'pending', purchase: res.purchase },
      );
    } catch (err) {
      dispatch({
        type: 'failure',
        error:
          err instanceof ApiError
            ? err
            : new ApiError(
                err instanceof Error ? err.message : 'No se pudo completar la verificación.',
                402,
                'PAYMENT_REJECTED',
              ),
      });
    }
  }

  function validEmail(): boolean {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setFieldError('Escribe un correo válido para el comprobante.');
      return false;
    }
    setFieldError(undefined);
    return true;
  }

  async function pay(e: FormEvent) {
    e.preventDefault();
    if (state.phase !== 'idle' && state.phase !== 'error') return; // doble clic: se ignora
    const token = testCardToken(card);
    if (!token) return setFieldError('Usa una de las tarjetas de prueba indicadas.');
    if (!validEmail()) return;
    await submitToken(token, state.key);
  }

  /** Culqi: el formulario seguro de Culqi (tarjeta o Yape) entrega solo el id del token. */
  async function payWithCulqi(e: FormEvent) {
    e.preventDefault();
    if (state.phase !== 'idle' && state.phase !== 'error') return; // doble clic: se ignora
    if (!gw?.publicKey || !validEmail()) return;
    if (opening.current) return; // ya se está abriendo el formulario (clics casi simultáneos)
    opening.current = true;
    setGwError('');
    try {
      await loadCulqiScript();
    } catch (err) {
      opening.current = false;
      return setGwError(
        err instanceof Error ? err.message : 'No pudimos cargar el formulario de pago.',
      );
    }
    const result = openCulqiCheckout({
      publicKey: gw.publicKey,
      amountCents: quote?.amountCents ?? course.priceCents ?? 0,
      email,
      title: course.title.slice(0, 40),
    });
    // El formulario ya se abrió (de forma síncrona): desde aquí lo cubre la página; si se cierra sin pagar
    // se puede volver a abrir.
    opening.current = false;
    const out = await result;
    if (out.kind === 'error') return setGwError(out.message);
    // Un token nuevo es un intento nuevo: clave nueva (la base de datos impide cobrar dos veces).
    await submitToken(out.token, newKey());
  }

  // Pago pendiente (202): se consulta hasta que la pasarela confirme o rechace (DA-004).
  const pendingId = state.phase === 'pending' ? state.purchaseId : null;
  useEffect(() => {
    if (!pendingId) return;
    let tries = 0;
    const timer = setInterval(async () => {
      tries++;
      try {
        const p = await authedApi<PurchaseResult['purchase']>(
          `/api/purchase/purchases/${pendingId}`,
        );
        if (p.status !== 'PENDING') dispatch({ type: 'resolved', purchase: p });
      } catch {
        /* se reintenta en el siguiente ciclo */
      }
      if (tries >= POLL_MAX) clearInterval(timer);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [pendingId, authedApi]);

  const enrollFree = useCallback(async () => {
    setFreeError('');
    try {
      const e = await authedApi<{ expiresAt: string | null }>('/api/purchase/enrollments/free', {
        method: 'POST',
        json: { courseSlug: course.slug },
      });
      setFreeResult(e);
    } catch (err) {
      setFreeError(
        err instanceof ApiError ? err.message : 'No pudimos inscribirte. Inténtalo de nuevo.',
      );
    }
  }, [authedApi, course.slug]);

  const amount = quote?.amountCents ?? course.priceCents;
  const learnHref = `/aprender/${encodeURIComponent(course.slug)}`;

  return (
    <div className="mx-auto max-w-2xl">
      <PageTitle>{free ? 'Inscripción gratuita' : 'Comprar el curso'}</PageTitle>
      <section
        aria-labelledby="resumen"
        className="mt-4 rounded-card border border-line bg-surface shadow-card p-5"
      >
        <h2 id="resumen" className="text-xl font-bold">
          {course.title}
        </h2>
        <p className="mt-1">Docente: {course.teacher.name}</p>
        <p className="mt-2 text-lg font-bold">
          {free ? (
            priceLabel(course)
          ) : quote ? (
            <>
              <span className="text-muted line-through">
                {formatPrice(quote.originalAmountCents)}
              </span>{' '}
              <span>{formatPrice(quote.amountCents)}</span>
            </>
          ) : (
            formatPrice(amount)
          )}
        </p>
      </section>

      {free ? (
        <div className="mt-6 space-y-4">
          {freeResult ? (
            <Alert kind="ok">
              <strong>¡Listo, estás inscrito!</strong>{' '}
              {freeResult.expiresAt
                ? `Tu acceso gratuito cierra el ${formatDate(freeResult.expiresAt)}.`
                : ''}
            </Alert>
          ) : (
            <>
              {freeError ? <Alert kind="error">{freeError}</Alert> : null}
              <p className="text-sm text-muted">
                Al inscribirte aceptas los <Link href="/terminos">Términos y condiciones</Link> y la{' '}
                <Link href="/privacidad">Política de privacidad</Link>. ¿Algún problema? Usa el{' '}
                <Link href="/libro-de-reclamaciones">Libro de Reclamaciones</Link>.
              </p>
              <Button type="button" onClick={enrollFree}>
                Inscribirme gratis
              </Button>
            </>
          )}
          {freeResult ? (
            <Link href={learnHref} className="inline-block font-semibold">
              Ir al curso
            </Link>
          ) : null}
        </div>
      ) : state.phase === 'paid' ? (
        <div className="mt-6 space-y-3">
          <Alert kind="ok">
            <strong>¡Compra confirmada!</strong> Ya tienes acceso al curso. También te enviamos un
            correo con el comprobante.
          </Alert>
          <Link href={learnHref} className="inline-block font-semibold">
            Empezar el curso
          </Link>
        </div>
      ) : state.phase === 'already' ? (
        <div className="mt-6 space-y-3">
          <Alert kind="info">{state.message}</Alert>
          <Link href="/mis-cursos" className="inline-block font-semibold">
            Ir a mis cursos
          </Link>
        </div>
      ) : (
        <div className="mt-6 space-y-6">
          <form onSubmit={applyCoupon} aria-label="Cupón de descuento" className="space-y-2">
            <Field
              id="coupon"
              name="coupon"
              label="Cupón de descuento (opcional)"
              autoComplete="off"
              value={coupon}
              onChange={(e) => setCoupon(e.target.value)}
            />
            <button type="submit" className={secondaryButtonClass}>
              Aplicar cupón
            </button>
            {couponMsg ? <Alert kind={couponMsg.kind}>{couponMsg.text}</Alert> : null}
          </form>

          {gwError ? <Alert kind="error">{gwError}</Alert> : null}
          {!gw && !gwError ? (
            <p role="status" className="text-sm text-muted">
              Preparando el pago…
            </p>
          ) : null}
          {gw ? (
            <form
              onSubmit={gw.gateway === 'culqi' ? payWithCulqi : pay}
              noValidate
              aria-label={gw.gateway === 'culqi' ? 'Pago con Culqi' : 'Pago con tarjeta'}
              className="space-y-4"
            >
              {gw.gateway === 'culqi' ? (
                <p className="text-sm text-muted">
                  Pagas con tarjeta o Yape en el formulario seguro de Culqi (entorno de integración:
                  no se cobra dinero real). Los datos de tu tarjeta nunca llegan a nuestros
                  servidores.
                </p>
              ) : (
                <fieldset className="space-y-2">
                  <legend className="text-base font-semibold">Tarjeta de prueba</legend>
                  <p className="text-sm text-muted">
                    Este entorno usa la pasarela de integración: no se cobra dinero real. Los datos
                    de tu tarjeta nunca llegan a nuestros servidores.
                  </p>
                  {TEST_CARDS.map((c) => (
                    <label key={c.number} className="flex min-h-11 items-center gap-3">
                      <input
                        type="radio"
                        name="card"
                        value={c.number}
                        checked={card === c.number}
                        onChange={() => setCard(c.number)}
                        className="h-5 w-5"
                      />
                      <span>
                        <span className="font-mono">{c.number}</span> — {c.label}
                      </span>
                    </label>
                  ))}
                </fieldset>
              )}
              <Field
                id="pay-email"
                name="email"
                type="email"
                label="Correo para el comprobante"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                error={fieldError}
              />

              {state.phase === 'rejected' ? (
                <Alert kind="error">
                  <p>{state.message}</p>
                  <button
                    type="button"
                    className="mt-2 font-semibold underline"
                    onClick={() => dispatch({ type: 'reset' })}
                  >
                    Intentar con otra tarjeta
                  </button>
                </Alert>
              ) : null}
              {state.phase === 'error' ? (
                <Alert kind="error">
                  {state.message}
                  {state.retryAfterSeconds
                    ? ` Podrás intentarlo de nuevo en ${Math.ceil(state.retryAfterSeconds / 60)} min.`
                    : ' No se realizó ningún cobro; puedes reintentar.'}
                </Alert>
              ) : null}
              {state.phase === 'verifying3ds' ? (
                <Alert kind="info">
                  <strong>Verificando con tu banco.</strong> Completa la verificación en la ventana
                  del banco; no cierres esta página ni vuelvas a pagar.
                </Alert>
              ) : null}
              {state.phase === 'pending' ? (
                <Alert kind="info">
                  <strong>Estamos confirmando tu pago.</strong> Puede tardar unos minutos; no
                  cierres esta página ni vuelvas a pagar.
                </Alert>
              ) : null}
              <p className="text-sm text-muted">
                Al pagar aceptas los <Link href="/terminos">Términos y condiciones</Link> y la{' '}
                <Link href="/privacidad">Política de privacidad</Link>. ¿Algún problema? Usa el{' '}
                <Link href="/libro-de-reclamaciones">Libro de Reclamaciones</Link>.
              </p>
              <Button
                type="submit"
                disabled={
                  state.phase === 'paying' ||
                  state.phase === 'pending' ||
                  state.phase === 'rejected'
                }
              >
                {state.phase === 'paying'
                  ? 'Procesando el pago…'
                  : gw.gateway === 'culqi'
                    ? `Pagar ${formatPrice(amount)} con tarjeta o Yape`
                    : `Pagar ${formatPrice(amount)}`}
              </Button>
            </form>
          ) : null}
        </div>
      )}
    </div>
  );
}
