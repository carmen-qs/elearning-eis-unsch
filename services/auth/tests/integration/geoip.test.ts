import { describe, expect, it } from 'vitest';
import { GeoipLiteLocator } from '../../src/infrastructure/geoip/geoip-lite-locator.js';

const geo = new GeoipLiteLocator();

describe('GeoipLiteLocator (base local, sin servicios externos)', () => {
  it.each([
    ['8.8.8.8', 'US'],
    ['1.1.1.1', 'AU'],
    ['200.48.225.130', 'PE'],
    ['190.116.0.1', 'PE'],
    ['177.0.0.1', 'BR'],
    ['2001:4860:4860::8888', 'US'],
  ])('%s → %s', (ip, country) => {
    expect(geo.country(ip)).toBe(country);
  });

  it.each(['10.0.0.1', '192.168.1.5', '172.16.0.9', '127.0.0.1', '::1', '0.0.0.0', 'abc', ''])(
    'una IP privada, local o inválida (%j) → null',
    (ip) => {
      expect(geo.country(ip)).toBeNull();
    },
  );
});
