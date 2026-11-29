export interface PurgeRequest {
  urls: string[];
  tags: string[];
}

/** Purga del borde (CDN). `data-model`/ADR-015: por URL por defecto, por etiqueta como opción. */
export interface CdnPurger {
  purge(request: PurgeRequest): Promise<void>;
}
