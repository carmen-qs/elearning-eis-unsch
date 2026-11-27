// data-model.md: users.email (único, normalizado), users.role (student|teacher|director)
import { describe, expect, it } from 'vitest';
import { normalizeEmail } from '../../../src/domain/email-normalizer.js';
import { DEFAULT_ROLE, ROLES, canAssignRoles, isRole } from '../../../src/domain/role.js';

describe('normalizeEmail', () => {
  it('pasa a minúsculas y quita espacios sobrantes', () => {
    expect(normalizeEmail('  Ana.Perez@UNSCH.edu.pe  ')).toBe('ana.perez@unsch.edu.pe');
  });

  it('trata correos con distinta capitalización como el mismo', () => {
    expect(normalizeEmail('A@B.com')).toBe(normalizeEmail('a@b.COM'));
  });

  it('no altera el resto del correo', () => {
    expect(normalizeEmail('a+tag@b.com')).toBe('a+tag@b.com');
  });
});

describe('Role', () => {
  it('define exactamente student, teacher y director', () => {
    expect([...ROLES]).toEqual(['student', 'teacher', 'director']);
  });

  it('el rol por defecto del registro público es student', () => {
    expect(DEFAULT_ROLE).toBe('student');
  });

  it('isRole acepta solo roles válidos', () => {
    expect(isRole('teacher')).toBe(true);
    expect(isRole('admin')).toBe(false);
    expect(isRole(undefined)).toBe(false);
  });

  it('solo la Dirección puede asignar roles', () => {
    expect(canAssignRoles('director')).toBe(true);
    expect(canAssignRoles('teacher')).toBe(false);
    expect(canAssignRoles('student')).toBe(false);
  });
});
