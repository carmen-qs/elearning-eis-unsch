import { describe, expect, it } from 'vitest';
import { clientIp } from '../../../src/http/client-ip.js';

const reqWith = (ip: string | undefined) => ({ ip }) as never;

describe('clientIp', () => {
  it('devuelve IPv4 e IPv6 válidas', () => {
    expect(clientIp(reqWith('203.0.113.9'))).toBe('203.0.113.9');
    expect(clientIp(reqWith('2001:db8::1'))).toBe('2001:db8::1');
    expect(clientIp(reqWith('::ffff:127.0.0.1'))).toBe('::ffff:127.0.0.1');
  });

  it('un valor que no es una IP (cabecera manipulada) se reemplaza por 0.0.0.0', () => {
    for (const bad of ['abc', "x'; DROP", '999.1.1.1', '', '1.2.3.4, 5.6.7.8']) {
      expect(clientIp(reqWith(bad))).toBe('0.0.0.0');
    }
  });

  it('si no hay IP usa 0.0.0.0', () => {
    expect(clientIp(reqWith(undefined))).toBe('0.0.0.0');
  });
});
