import { z } from 'zod';

const slug = z.string().trim().min(1).max(200);
const couponCode = z.string().trim().min(1).max(40);

export const idempotencyHeader = z.object({
  'idempotency-key': z
    .string()
    .min(8, 'La clave debe tener entre 8 y 100 caracteres')
    .max(100)
    .regex(/^[A-Za-z0-9._:-]+$/, 'La clave solo admite letras, números y . _ : -'),
});

export const createPurchaseBody = z
  .object({
    courseSlug: slug,
    // Ids de token de la pasarela (tkn_… tarjeta, ype_… Yape, tok_… falsa): solo letras, números y _.
    paymentToken: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[A-Za-z0-9_]+$/, 'Formato de token no válido'),
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    couponCode: couponCode.optional(),
    /** Huella del dispositivo de Culqi3DS (antifraude); opcional. */
    deviceId: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .regex(/^[A-Za-z0-9_.-]+$/)
      .optional(),
  })
  .strict();

/** Lo que devuelve Culqi3DS: un objeto plano de valores simples y de tamaño acotado. */
export const confirm3dsBody = z
  .object({
    paymentToken: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[A-Za-z0-9_]+$/, 'Formato de token no válido'),
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    parameters3DS: z
      .record(z.string().max(64), z.union([z.string().max(2000), z.number(), z.boolean()]))
      .refine((o) => Object.keys(o).length > 0 && Object.keys(o).length <= 30, {
        message: 'Parámetros 3DS no válidos',
      }),
    deviceId: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .regex(/^[A-Za-z0-9_.-]+$/)
      .optional(),
  })
  .strict();

export const quoteBody = z.object({ courseSlug: slug, couponCode: couponCode.optional() }).strict();
export const enrollFreeBody = z.object({ courseSlug: slug }).strict();

export const idParams = z.object({ id: z.uuid() });
export const courseIdParams = z.object({ courseId: z.uuid() });

export const pageQuery = (maxSize: number, defSize: number) =>
  z.object({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(maxSize).default(defSize),
  });

export const createCouponBody = z
  .object({
    code: z
      .string()
      .trim()
      .min(3)
      .max(40)
      .regex(/^[A-Za-z0-9_-]+$/, 'El código solo admite letras, números, guion y guion bajo'),
    discountPct: z.number().int().min(1).max(100),
    validFrom: z.iso
      .datetime({ offset: true })
      .transform((s) => new Date(s))
      .optional(),
    validUntil: z.iso.datetime({ offset: true }).transform((s) => new Date(s)),
    maxUses: z.number().int().min(1).max(1_000_000),
  })
  .strict();

/** Spec 018: hoja del Libro de Reclamaciones (la validación de negocio está en el dominio). */
const text = (max: number) => z.string().max(max);
export const complaintBody = z
  .object({
    consumer: z
      .object({
        name: text(200),
        docType: z.enum(['DNI', 'CE', 'PASAPORTE'], 'Elige el tipo de documento'),
        docNumber: text(20),
        address: text(300),
        phone: text(30),
        email: text(300),
        isMinor: z.boolean(),
        guardianName: text(200).nullish(),
        guardianDoc: text(20).nullish(),
      })
      .strict(),
    good: z
      .object({
        kind: z.enum(['product', 'service'], 'Elige producto o servicio'),
        amountCents: z.number().int().nullable(),
        description: text(300),
      })
      .strict(),
    kind: z.enum(['reclamo', 'queja'], 'Elige reclamo o queja'),
    detail: text(4_000),
    request: text(2_000),
    accepted: z.boolean(),
  })
  .strict();

export const complaintsQuery = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
