export interface GeoLocator {
  /** País ISO 3166-1 alfa-2 de la IP, o null si es privada o desconocida. */
  country(ip: string): string | null;
}
