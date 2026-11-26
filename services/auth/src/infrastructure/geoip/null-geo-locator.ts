import type { GeoLocator } from '../../application/ports/geo-locator.js';

/** Hasta US6 (geoip-lite) no se resuelve el país: las sesiones quedan con `sessions.country` nulo. */
export class NullGeoLocator implements GeoLocator {
  country(): string | null {
    return null;
  }
}
