import { describe, expect, it } from 'vitest';
import { DomainError } from '../../../src/domain/errors.js';

describe('DomainError', () => {
  it('lleva código, mensaje y detalles, y es un Error', () => {
    const err = new DomainError('COURSE_INCOMPLETE', 'Faltan datos', ['descripción']);
    expect(err).toBeInstanceOf(Error);
    expect(err).toMatchObject({
      name: 'DomainError',
      code: 'COURSE_INCOMPLETE',
      message: 'Faltan datos',
      details: ['descripción'],
    });
  });

  it('los detalles son opcionales', () => {
    expect(new DomainError('NOT_FOUND', 'No existe').details).toBeUndefined();
  });
});
