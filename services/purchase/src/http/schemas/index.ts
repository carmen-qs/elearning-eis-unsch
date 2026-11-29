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
    paymentToken: z.string().trim().min(1).max(200),
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    couponCode: couponCode.optional(),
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
