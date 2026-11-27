import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { validated } from '../../../src/http/middleware/validate.js';

const schema = z.object({ limit: z.coerce.number().default(20) });

describe('validated', () => {
  it('devuelve los datos ya validados y tipados', () => {
    const res = { locals: { valid_query: { limit: 5 } } };
    expect(validated(res, 'query', schema).limit).toBe(5);
  });

  it('falla de forma explícita si la ruta no validó esa parte', () => {
    expect(() => validated({ locals: {} }, 'params', schema)).toThrow(/validate\(\{ params \}\)/);
  });
});
