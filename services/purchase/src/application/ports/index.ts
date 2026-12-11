import type { EnrollmentType } from '../../domain/enrollment.js';
import type { PaymentStatus } from '../../domain/payment.js';

export interface Clock {
  now(): Date;
}

export interface AppLogger {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

// ---------------------------------------------------------------- pasarela de pago

export interface ChargeRequest {
  /** Id del pago: referencia única que permite recuperar un cargo de resultado desconocido. */
  reference: string;
  amountCents: number;
  currency: 'PEN';
  /** Token de la pasarela (tarjeta o Yape). Nunca se guarda ni se registra. */
  token: string;
  email: string;
  description: string;
  /** Parámetros devueltos por Culqi3DS al reenviar el cargo tras la autenticación del banco. */
  authentication3DS?: Record<string, unknown> | undefined;
  /** Huella del dispositivo (Culqi3DS) para antifraude; opcional. */
  deviceId?: string | undefined;
  /** Datos del alumno para el antifraude (Culqi los muestra en el panel); opcionales. */
  payer?:
    { firstName: string; lastName?: string | undefined; phone?: string | undefined } | undefined;
}

export interface ChargeResult {
  /** `requires_action`: el banco pide autenticación 3DS; el pago sigue pendiente (ADR-020). */
  status: 'approved' | 'rejected' | 'pending' | 'requires_action';
  chargeId: string | null;
  /** Motivo en español cuando `status = rejected`. */
  reason?: string;
  /** Qué debe completar el navegador cuando `status = requires_action`. */
  action?: { type: 'three_ds' };
}

/** Aviso de la pasarela ya contrastado con ella: solo `result` (su respuesta) decide el estado. */
export interface WebhookResolution {
  /** Id único del aviso (deduplicación). */
  eventId: string;
  /** Id del pago de la plataforma, leído de la respuesta de la pasarela, nunca del aviso. */
  reference: string;
  result: ChargeResult;
}

/** Datos públicos para el navegador (la llave pública no es secreta). */
export interface LookupHint {
  chargeId?: string | null | undefined;
  /** Sin id de cargo, Culqi se consulta por monto y ventana de fechas (no filtra por metadata). */
  amountCents?: number | undefined;
  createdAt?: Date | undefined;
}

export interface PublicGatewayConfig {
  gateway: 'culqi' | 'fake';
  publicKey: string | null;
}

/** La pasarela no respondió o falló de forma transitoria: el resultado del cargo es desconocido. */
export class GatewayUnavailableError extends Error {
  constructor(message = 'La pasarela de pago no respondió') {
    super(message);
    this.name = 'GatewayUnavailableError';
  }
}

/** El aviso de la pasarela falsa no pudo autenticarse (Culqi no firma sus avisos). */
export class WebhookAuthError extends Error {
  constructor() {
    super('Firma del aviso inválida');
    this.name = 'WebhookAuthError';
  }
}

export interface PaymentGateway {
  readonly name: 'culqi' | 'fake';
  /** Los tokens de la pasarela se consumen al cobrar (Culqi): un token no puede usarse en dos pagos. */
  readonly singleUseTokens: boolean;
  /** Lanza `GatewayUnavailableError` si el resultado es desconocido (timeout, 5xx, red). */
  charge(req: ChargeRequest): Promise<ChargeResult>;
  /**
   * Busca el cargo del pago `reference`; `null` si la pasarela no tiene ninguno. Con `hint.chargeId`
   * (cuando ya se conoce) se consulta directo por id; Culqi no filtra por referencia.
   */
  lookup(reference: string, hint?: LookupHint): Promise<ChargeResult | null>;
  /**
   * Convierte un aviso en un resultado verificado. Culqi no firma sus avisos: el adaptador solo toma un
   * puntero del cuerpo y re-consulta a la pasarela; `null` si el aviso no es utilizable. Lanza
   * `WebhookAuthError` solo en la pasarela falsa (firma propia de pruebas) y `GatewayUnavailableError`
   * si no pudo consultar.
   */
  resolveWebhook(
    rawBody: Buffer,
    headers: Record<string, string | undefined>,
    opts?: { skip?: (eventId: string) => Promise<boolean> },
  ): Promise<WebhookResolution | null>;
  publicConfig(): PublicGatewayConfig;
}

// ---------------------------------------------------------------- catálogo

export interface CourseInfo {
  id: string;
  slug: string;
  title: string;
  modality: 'paid' | 'free_limited';
  priceCents: number | null;
  accessWindow: { start: Date; end: Date } | null;
  /** Spec 017 (FR-026): `false` mientras el curso está «Próximamente»; no se compra ni se inscribe. */
  available: boolean;
}

export class CourseDirectoryUnavailableError extends Error {
  constructor() {
    super('El catálogo no está disponible');
    this.name = 'CourseDirectoryUnavailableError';
  }
}

export interface CourseDirectory {
  /** `null` si el curso no existe o no está publicado. Lanza `CourseDirectoryUnavailableError`. */
  getBySlug(slug: string): Promise<CourseInfo | null>;
}

// ---------------------------------------------------------------- Redis

export interface StoredResponse {
  status: number;
  body: unknown;
}

export type IdempotencyRecord =
  | { state: 'processing'; fingerprint: string }
  | { state: 'completed'; fingerprint: string; response: StoredResponse };

export interface IdempotencyStore {
  /** `SET NX`: `acquired` si la clave era nueva; si no, el registro existente. Lanza si Redis falla. */
  reserve(
    userId: string,
    key: string,
    fingerprint: string,
  ): Promise<{ kind: 'acquired' } | { kind: 'existing'; record: IdempotencyRecord }>;
  complete(
    userId: string,
    key: string,
    fingerprint: string,
    response: StoredResponse,
  ): Promise<void>;
  /** Libera la clave (el intento falló antes de cualquier cobro). */
  release(userId: string, key: string): Promise<void>;
}

export interface RateLimiter {
  /** `scope` separa los contadores (compra, cotización…). */
  hit(userId: string, scope?: string): Promise<{ allowed: boolean; retryAfterSeconds: number }>;
}

// ---------------------------------------------------------------- persistencia

export interface PaymentRecord {
  id: string;
  userId: string;
  courseId: string;
  courseSlug: string;
  currency: 'PEN';
  originalAmountCents: number;
  amountCents: number;
  couponId: string | null;
  couponCode: string | null;
  gateway: string;
  gatewayChargeId: string | null;
  status: PaymentStatus;
  rejectReason: string | null;
  idempotencyKey: string;
  requestFingerprint: string;
  couponReleased: boolean;
  /** sha256 del token de pago (solo con pasarelas de token de un solo uso); nunca el token. */
  tokenHash: string | null;
  /** El banco exige autenticación 3DS: el pago sigue PENDING hasta completarla. */
  threeDsRequired: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface EnrollmentRecord {
  id: string;
  userId: string;
  courseId: string;
  courseSlug: string;
  type: EnrollmentType;
  paymentId: string | null;
  expiresAt: Date | null;
  createdAt: Date;
}

export interface CouponRecord {
  id: string;
  code: string;
  discountPct: number;
  validFrom: Date;
  validUntil: Date;
  maxUses: number;
  usedCount: number;
  active: boolean;
  createdAt: Date;
}

export type InsertPaymentResult =
  'inserted' | 'idempotency_conflict' | 'pending_exists' | 'token_reused';

export interface PaymentWriter {
  insert(p: Omit<PaymentRecord, 'couponCode' | 'updatedAt'>): Promise<InsertPaymentResult>;
  findByKey(userId: string, key: string): Promise<PaymentRecord | null>;
  /** `SELECT ... FOR UPDATE`. */
  lock(id: string): Promise<PaymentRecord | null>;
  /** Solo desde PENDING. */
  resolve(
    id: string,
    to: {
      status: Exclude<PaymentStatus, 'PENDING'>;
      chargeId?: string | null;
      reason?: string | null;
    },
    now: Date,
  ): Promise<void>;
  markCouponReleased(id: string): Promise<void>;
  /** Pago aún PENDING: guarda el id del cargo (si se conoce) y si espera 3DS. */
  markCharge(id: string, chargeId: string | null, threeDsRequired: boolean): Promise<void>;
  /** Id del pago PENDING de (usuario, curso) que espera 3DS (aún no se cobró), si existe. */
  findPendingThreeDs(userId: string, courseId: string): Promise<string | null>;
  /** Reclama (una sola vez) la confirmación 3DS de un pago: `false` si ya no espera 3DS o ya la reclamó otro. */
  claimThreeDs(id: string): Promise<boolean>;
  /** Pendientes con más de `olderThan` de antigüedad, arrendados con `SKIP LOCKED`. */
  claimPendingIds(olderThan: Date, limit: number): Promise<string[]>;
}

export interface EnrollmentWriter {
  find(userId: string, courseId: string): Promise<EnrollmentRecord | null>;
  /** `false` si ya existía (único usuario-curso). */
  insert(e: EnrollmentRecord): Promise<boolean>;
  /** Marca y devuelve las gratuitas vencidas aún no notificadas (`SKIP LOCKED`). */
  claimExpired(now: Date, limit: number): Promise<EnrollmentRecord[]>;
}

export type ReserveCouponResult =
  { ok: true; coupon: CouponRecord } | { ok: false; problem: string };

export interface CouponWriter {
  /** Incremento atómico de usos con todas las condiciones en una sola sentencia. */
  reserve(code: string, now: Date): Promise<ReserveCouponResult>;
  release(couponId: string): Promise<void>;
  insert(c: CouponRecord & { createdBy: string }): Promise<'inserted' | 'duplicate'>;
  deactivate(id: string, by: string, now: Date): Promise<CouponRecord | null>;
}

export interface DomainEvent {
  type: 'enrollment.created' | 'enrollment.expired' | 'payment.confirmed' | 'complaint.filed';
  occurredAt: string;
  requestId: string;
  payload: Record<string, unknown>;
}

export interface AuditEntry {
  actorId: string;
  action: string;
  entity: string;
  entityId: string;
  data?: Record<string, unknown>;
}

export interface Tx {
  /** Candado de asesoría de la transacción por (usuario, curso): serializa compras y cierres de pago. */
  lockUserCourse(userId: string, courseId: string): Promise<void>;
  payments: PaymentWriter;
  enrollments: EnrollmentWriter;
  coupons: CouponWriter;
  audit: { record(e: AuditEntry): Promise<void> };
  outbox: { add(events: DomainEvent[]): Promise<void> };
  complaints: ComplaintWriter;
  /** Avisos de la pasarela ya procesados: `false` si el evento ya estaba registrado. */
  gatewayEvents: {
    register(
      eventId: string,
      paymentId: string | null,
      outcome: 'processed' | 'ignored',
    ): Promise<boolean>;
  };
}

/** Spec 018: hoja del Libro de Reclamaciones (registro de solo anexar). */
export interface ComplaintRecord {
  id: string;
  number: string;
  year: number;
  seq: number;
  kind: 'reclamo' | 'queja';
  consumerName: string;
  docType: 'DNI' | 'CE' | 'PASAPORTE';
  docNumber: string;
  address: string;
  phone: string;
  email: string;
  isMinor: boolean;
  guardianName: string | null;
  guardianDoc: string | null;
  goodKind: 'product' | 'service';
  amountCents: number | null;
  description: string;
  detail: string;
  request: string;
  /** Usuario con sesión, si la había (el libro no exige cuenta). */
  userId: string | null;
  filedAt: Date;
  /** `AAAA-MM-DD` (Lima). */
  responseDueOn: string;
}

export interface ComplaintWriter {
  /** Siguiente correlativo del año, bloqueando la fila del año hasta el fin de la transacción (sin huecos). */
  nextSeq(year: number): Promise<number>;
  insert(c: ComplaintRecord): Promise<void>;
}

export interface ComplaintReader {
  /** Más reciente primero; `cursor` es el `id` de la última fila de la página anterior. */
  listComplaints(
    cursor: string | null,
    limit: number,
  ): Promise<{ items: ComplaintRecord[]; nextCursor: string | null }>;
}

export interface UnitOfWork {
  run<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface PurchaseReader {
  listPayments(userId: string, page: number, pageSize: number): Promise<Page<PaymentRecord>>;
  getPayment(userId: string, id: string): Promise<PaymentRecord | null>;
  getPaymentById(id: string): Promise<PaymentRecord | null>;
  listEnrollments(userId: string): Promise<EnrollmentRecord[]>;
  findEnrollment(userId: string, courseId: string): Promise<EnrollmentRecord | null>;
  listCoupons(page: number, pageSize: number): Promise<Page<CouponRecord>>;
  findCouponByCode(code: string): Promise<CouponRecord | null>;
  /** ¿Ya se procesó este aviso de la pasarela? (evita consultar de nuevo a la pasarela). */
  hasProcessedGatewayEvent(eventId: string): Promise<boolean>;
}

export interface EventPublisher {
  publish(event: DomainEvent): Promise<void>;
}

export interface OutboxRow {
  id: number;
  attempts: number;
  createdAt: Date;
  payload: DomainEvent;
}

export interface OutboxStore {
  claim(limit: number, leaseMs: number, now: Date): Promise<OutboxRow[]>;
  markProcessed(id: number, now: Date): Promise<void>;
  markFailed(id: number, error: string, retryAt: Date): Promise<void>;
  oldestPendingAgeMs(now: Date): Promise<number | null>;
  deleteProcessedBefore(before: Date): Promise<number>;
}

export interface PurchaseMetrics {
  enrollments: { total: number; last7d: number; paid: number; free: number };
  payments: { paid: number; pending: number; rejected: number };
  /** Ingresos confirmados en céntimos de PEN. */
  revenueCents: number;
  activeCoupons: number;
}
export interface MetricsReader {
  summary(now: Date): Promise<PurchaseMetrics>;
}
