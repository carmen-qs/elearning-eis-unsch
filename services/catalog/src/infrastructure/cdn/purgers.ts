import type { CdnPurger, PurgeRequest } from '../../application/ports/cdn-purger.js';
import type { AppLogger } from '../../application/ports/logger.js';

/** Sin CDN: no hay nada que purgar. */
export class NoopCdnPurger implements CdnPurger {
  async purge(_request: PurgeRequest): Promise<void> {
    // intencionalmente vacío
  }
}

/** Desarrollo: registra lo que se purgaría. El adaptador de Cloudflare queda fuera de esta versión. */
export class LogCdnPurger implements CdnPurger {
  constructor(private readonly logger: Pick<AppLogger, 'info'>) {}
  async purge(request: PurgeRequest): Promise<void> {
    this.logger.info({ urls: request.urls, tags: request.tags }, 'purga del borde (simulada)');
  }
}
