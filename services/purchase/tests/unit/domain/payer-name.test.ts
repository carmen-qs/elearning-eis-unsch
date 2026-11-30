import { describe, expect, it } from 'vitest';
import { splitFullName } from '../../../src/domain/payer-name.js';

describe('splitFullName (nombre completo → first_name / last_name de Culqi)', () => {
  it.each([
    ['Luis Alberto Ramos Ccoicca', { firstName: 'Luis Alberto', lastName: 'Ramos Ccoicca' }],
    ['María Elena Gutiérrez Pariona', { firstName: 'María Elena', lastName: 'Gutiérrez Pariona' }],
    ['Katherine Yupanqui Ayala', { firstName: 'Katherine', lastName: 'Yupanqui Ayala' }],
    ['Ana Quispe', { firstName: 'Ana', lastName: 'Quispe' }],
    [
      '  Jhon   Edison  Quispe   Palomino ',
      { firstName: 'Jhon Edison', lastName: 'Quispe Palomino' },
    ],
  ])('%s', (full, expected) => {
    expect(splitFullName(full)).toEqual(expected);
  });

  it('un solo nombre: solo first_name (no se inventa un apellido)', () => {
    expect(splitFullName('Madonna')).toEqual({ firstName: 'Madonna' });
  });

  it('vacío, ausente o demasiado corto: nada que enviar', () => {
    expect(splitFullName(undefined)).toBeNull();
    expect(splitFullName('')).toBeNull();
    expect(splitFullName('   ')).toBeNull();
    expect(splitFullName('A')).toBeNull();
  });

  it('recorta cada parte a 50 caracteres y quita caracteres de control', () => {
    const r = splitFullName(`${'A'.repeat(80)} ${'B'.repeat(80)}\u0000`);
    expect(r?.firstName).toHaveLength(50);
    expect(r?.lastName).toHaveLength(50);
    expect(JSON.stringify(r)).not.toContain('\u0000');
  });
});
