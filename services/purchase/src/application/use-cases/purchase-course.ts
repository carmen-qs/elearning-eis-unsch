import { createHash, randomUUID } from 'node:crypto';
import { COUPON_MESSAGES, normalizeCouponCode } from '../../domain/coupon.js';
import { splitFullName } from '../../domain/payer-name.js';
import { applyDiscount } from '../../domain/pricing.js';
import { DomainError } from '../../domain/errors.js';
import {
  CourseDirectoryUnavailableError,
  GatewayUnavailableError,
  type AppLogger,
  type ChargeResult,
  type Clock,
  type CourseDirectory,
  type EnrollmentRecord,
  type IdempotencyStore,
  type PaymentGateway,
  type PaymentRecord,
  type RateLimiter,
  type StoredResponse,
  type UnitOfWork,
} from '../ports/index.js';
import { settlePaidInTx, settleRejectedInTx } from '../settle-payment.js';
import { toEnrollmentView, toPurchaseView } from '../views.js';

export interface PurchaseDeps {
  uow: UnitOfWork;
  courses: CourseDirectory;
  gateway: PaymentGateway;
  idempotency: IdempotencyStore;
  rateLimiter: RateLimiter;
  clock: Clock;
  logger: AppLogger;
  newId?: () => string;
  /** Adelanta el relé del outbox tras confirmar. */
  kick?: () => void;
}

export interface PurchaseInput {
  userId: string;
  courseSlug: string;
  paymentToken: string;
  email: string;
  couponCode?: string | undefined;
  deviceId?: string | undefined;
  /** Nombre completo del perfil (claim `name` del token); alimenta el antifraude de la pasarela. */
  payerName?: string | undefined;
  idempotencyKey: string;
  requestId: string;
}

export interface PurchaseOutcome extends StoredResponse {
  replayed: boolean;
}

export const unavailable = () =>
  new DomainError(
    'SERVICE_UNAVAILABLE',
    'El servicio no está disponible temporalmente. No se realizó ningún cobro; inténtalo de nuevo en unos segundos.',
  );

/** Huella del token de pago (irreversible): permite detectar su reutilización sin guardarlo. */
export const tokenHashOf = (token: string) => createHash('sha256').update(token).digest('hex');

export function fingerprintOf(
  i: Pick<PurchaseInput, 'courseSlug' | 'paymentToken' | 'email' | 'couponCode'>,
) {
  const coupon = i.couponCode ? normalizeCouponCode(i.couponCode) : '';
  return createHash('sha256')
    .update([i.courseSlug, i.paymentToken, i.email.toLowerCase(), coupon].join('\u0000'))
    .digest('hex');
}

const rejectedBody = (reason: string, purchase: ReturnType<typeof toPurchaseView>) => ({
  error: {
    code: 'PAYMENT_REJECTED',
    message: `Tu pago fue rechazado: ${reason}`,
    details: { purchase },
  },
});

/** CU-03. Ver ADR-017 para el orden de operaciones y las barreras contra el cobro doble. */
export class PurchaseCourseUseCase {
  constructor(private readonly d: PurchaseDeps) {}

  async execute(input: PurchaseInput): Promise<PurchaseOutcome> {
    const { idempotency, rateLimiter } = this.d;
    const fingerprint = fingerprintOf(input);

    let reserved;
    try {
      reserved = await idempotency.reserve(input.userId, input.idempotencyKey, fingerprint);
    } catch (err) {
      this.d.logger.error({ err: String(err) }, 'idempotencia: Redis no disponible');
      throw unavailable();
    }
    if (reserved.kind === 'existing') {
      const rec = reserved.record;
      if (rec.fingerprint !== fingerprint) {
        throw new DomainError(
          'IDEMPOTENCY_KEY_REUSED',
          'Esa clave de idempotencia ya se usó con otra solicitud. Genera una clave nueva.',
        );
      }
      if (rec.state === 'processing') {
        throw new DomainError(
          'REQUEST_IN_PROGRESS',
          'Tu compra se está procesando. Espera un momento.',
          {
            retryAfterSeconds: 2,
          },
        );
      }
      return { ...rec.response, replayed: true };
    }

    let limit;
    try {
      limit = await rateLimiter.hit(input.userId);
    } catch {
      await idempotency.release(input.userId, input.idempotencyKey).catch(() => undefined);
      throw unavailable();
    }
    if (!limit.allowed) {
      await idempotency.release(input.userId, input.idempotencyKey).catch(() => undefined);
      throw new DomainError(
        'RATE_LIMITED',
        'Demasiados intentos de compra. Espera unos minutos e inténtalo de nuevo.',
        {
          retryAfterSeconds: limit.retryAfterSeconds,
        },
      );
    }

    let outcome: { response: StoredResponse; charged: boolean };
    try {
      outcome = await this.process(input, fingerprint);
    } catch (err) {
      // Error anterior a cualquier cobro: se libera la clave para que el usuario pueda corregir y reintentar.
      await idempotency.release(input.userId, input.idempotencyKey).catch(() => undefined);
      throw err;
    }
    try {
      await idempotency.complete(input.userId, input.idempotencyKey, fingerprint, outcome.response);
    } catch (err) {
      // La base conserva el resultado (índice único): una repetición lo reconstruye.
      this.d.logger.warn({ err: String(err) }, 'idempotencia: no se pudo guardar el resultado');
    }
    this.d.kick?.();
    return { ...outcome.response, replayed: false };
  }

  private async process(
    input: PurchaseInput,
    fingerprint: string,
  ): Promise<{ response: StoredResponse; charged: boolean }> {
    const { uow, courses, gateway, clock } = this.d;
    const newId = this.d.newId ?? randomUUID;

    let course;
    try {
      course = await courses.getBySlug(input.courseSlug);
    } catch (err) {
      if (err instanceof CourseDirectoryUnavailableError) throw unavailable();
      throw err;
    }
    if (!course) throw new DomainError('NOT_FOUND', 'El curso no está disponible');
    if (!course.available) {
      throw new DomainError('COURSE_NOT_AVAILABLE', 'Este curso aún no está disponible');
    }
    if (course.modality !== 'paid' || !course.priceCents || course.priceCents <= 0) {
      throw new DomainError(
        'COURSE_NOT_PAID',
        'Este curso es gratuito: usa la inscripción gratuita',
      );
    }
    const original = course.priceCents;
    const couponCode = input.couponCode ? normalizeCouponCode(input.couponCode) : undefined;
    const now = clock.now();
    const paymentId = newId();

    // 1) Transacción corta: reserva el cupón e inserta el pago pendiente (o lo reconstruye si ya existía).
    const reservation = await uow.run(async (tx) => {
      await tx.lockUserCourse(input.userId, course.id);
      const existingEnrollment = await tx.enrollments.find(input.userId, course.id);
      if (existingEnrollment)
        throw new DomainError('ALREADY_ENROLLED', 'Ya estás inscrito en este curso');

      const prior = await tx.payments.findByKey(input.userId, input.idempotencyKey);
      if (prior) return { kind: 'prior' as const, payment: prior };

      // Un 3DS abandonado (el banco aún no cobró nada) no debe bloquear un nuevo intento: se reemplaza.
      const stale = await tx.payments.findPendingThreeDs(input.userId, course.id);
      if (stale) {
        await settleRejectedInTx(
          tx,
          stale,
          'EXPIRED',
          'Se reemplazó por un nuevo intento de pago.',
          now,
        );
      }

      let couponId: string | null = null;
      let amount = original;
      if (couponCode) {
        const r = await tx.coupons.reserve(couponCode, now);
        if (!r.ok) {
          throw new DomainError(
            r.problem,
            COUPON_MESSAGES[r.problem as keyof typeof COUPON_MESSAGES] ?? 'El cupón no es válido',
          );
        }
        couponId = r.coupon.id;
        amount = applyDiscount(original, r.coupon.discountPct).amountCents;
      }
      const free = amount === 0;
      const record: Omit<PaymentRecord, 'couponCode' | 'updatedAt'> = {
        id: paymentId,
        userId: input.userId,
        courseId: course.id,
        courseSlug: course.slug,
        currency: 'PEN',
        originalAmountCents: original,
        amountCents: amount,
        couponId,
        gateway: free ? 'none' : gateway.name,
        gatewayChargeId: null,
        status: 'PENDING',
        rejectReason: null,
        idempotencyKey: input.idempotencyKey,
        requestFingerprint: fingerprint,
        couponReleased: false,
        // Culqi consume el token al cobrar: se guarda solo su hash para impedir reutilizarlo.
        tokenHash: !free && gateway.singleUseTokens ? tokenHashOf(input.paymentToken) : null,
        threeDsRequired: false,
        createdAt: now,
      };
      const inserted = await tx.payments.insert(record);
      if (inserted === 'pending_exists') {
        throw new DomainError(
          'PURCHASE_PENDING',
          'Ya tienes una compra de este curso en proceso. Espera su confirmación.',
        );
      }
      if (inserted === 'token_reused') {
        throw new DomainError(
          'PAYMENT_TOKEN_REUSED',
          'Ese medio de pago ya se usó en otro intento. Vuelve a ingresar los datos de tu tarjeta o Yape.',
        );
      }
      if (inserted === 'idempotency_conflict') {
        throw new DomainError(
          'REQUEST_IN_PROGRESS',
          'Tu compra se está procesando. Espera un momento.',
          { retryAfterSeconds: 2 },
        );
      }
      if (free) {
        // Cupón del 100 %: no hay nada que cobrar (DA-002).
        const settled = await settlePaidInTx(
          tx,
          paymentId,
          { userId: input.userId, courseId: course.id },
          null,
          input.requestId,
          now,
          newId,
        );
        return {
          kind: 'done' as const,
          payment: settled!.payment,
          enrollment: settled!.enrollment,
        };
      }
      return {
        kind: 'new' as const,
        payment: { ...record, couponCode: couponCode ?? null, updatedAt: now } as PaymentRecord,
      };
    });

    if (reservation.kind === 'prior') {
      if (reservation.payment.requestFingerprint !== fingerprint) {
        throw new DomainError(
          'IDEMPOTENCY_KEY_REUSED',
          'Esa clave de idempotencia ya se usó con otra solicitud. Genera una clave nueva.',
        );
      }
      return { response: await this.responseFor(reservation.payment), charged: false };
    }
    if (reservation.kind === 'done') {
      return {
        response: this.paidResponse(reservation.payment, reservation.enrollment, clock.now()),
        charged: false,
      };
    }

    // 2) Cobro fuera de la transacción de base de datos.
    let result: ChargeResult;
    try {
      result = await gateway.charge({
        reference: paymentId,
        amountCents: reservation.payment.amountCents,
        currency: 'PEN',
        token: input.paymentToken,
        email: input.email,
        description: `Curso ${course.title}`.slice(0, 80),
        deviceId: input.deviceId,
        payer: splitFullName(input.payerName) ?? undefined,
      });
    } catch (err) {
      if (err instanceof GatewayUnavailableError) {
        this.d.logger.warn({ paymentId }, 'pasarela sin respuesta: el pago queda pendiente');
        return { response: this.pendingResponse(reservation.payment), charged: true };
      }
      throw err;
    }

    // 3) Resultado.
    if (result.status === 'requires_action') {
      // El banco pide 3DS: el pago sigue pendiente y el navegador completa la autenticación.
      await uow.run((tx) => tx.payments.markCharge(paymentId, result.chargeId, true));
      return {
        response: this.pendingResponse({ ...reservation.payment, threeDsRequired: true }),
        charged: true,
      };
    }
    if (result.status === 'pending') {
      return { response: this.pendingResponse(reservation.payment), charged: true };
    }
    const at = clock.now();
    if (result.status === 'approved') {
      const settled = await uow.run((tx) =>
        settlePaidInTx(
          tx,
          paymentId,
          { userId: input.userId, courseId: course.id },
          result.chargeId,
          input.requestId,
          at,
          newId,
        ),
      );
      return {
        response: this.paidResponse(settled!.payment, settled!.enrollment, at),
        charged: true,
      };
    }
    const reason = result.reason ?? 'La pasarela no aprobó el cargo';
    const rejected = await uow.run((tx) =>
      settleRejectedInTx(tx, paymentId, 'REJECTED', reason, at),
    );
    return {
      response: this.rejectedResponse(
        rejected ?? { ...reservation.payment, status: 'REJECTED', rejectReason: reason },
      ),
      charged: false,
    };
  }

  private paidResponse(
    payment: PaymentRecord,
    enrollment: EnrollmentRecord | null,
    now: Date,
  ): StoredResponse {
    return {
      status: 201,
      body: {
        purchase: toPurchaseView(payment),
        enrollment: enrollment ? toEnrollmentView(enrollment, now) : null,
      },
    };
  }

  private pendingResponse(payment: PaymentRecord): StoredResponse {
    return {
      status: 202,
      body: {
        purchase: toPurchaseView({ ...payment, status: 'PENDING' }),
        enrollment: null,
        ...(payment.threeDsRequired ? { action: { type: 'three_ds' as const } } : {}),
      },
    };
  }

  private rejectedResponse(payment: PaymentRecord): StoredResponse {
    return {
      status: 402,
      body: rejectedBody(payment.rejectReason ?? 'rechazado', toPurchaseView(payment)),
    };
  }

  /** Reconstruye la respuesta de un pago ya existente (la clave de Redis se perdió o no se completó). */
  private async responseFor(p: PaymentRecord): Promise<StoredResponse> {
    const now = this.d.clock.now();
    if (p.status === 'PAID') {
      const enrollment = await this.d.uow.run((tx) => tx.enrollments.find(p.userId, p.courseId));
      return this.paidResponse(p, enrollment, now);
    }
    if (p.status === 'PENDING') return this.pendingResponse(p);
    return this.rejectedResponse(p);
  }
}
