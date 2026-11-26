import geoip from 'geoip-lite';
import type { GeoLocator } from '../../application/ports/geo-locator.js';

/**
 * País de una IP con la base de datos que `geoip-lite` incluye en el paquete: sin servicios
 * externos, sin llamadas de red y sin costo por consulta. Las IP privadas, locales o inválidas
 * devuelven null. La base solo se actualiza al actualizar el paquete (`geoip-lite` documenta
 * `npm run-script updatedb`, que requiere una licencia gratuita de MaxMind).
 */
export class GeoipLiteLocator implements GeoLocator {
  country(ip: string): string | null {
    return geoip.lookup(ip)?.country || null;
  }
}
