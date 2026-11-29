import type { NextConfig } from 'next';

// En desarrollo la web (3000) y el gateway (8080) son orígenes distintos: `/api/*` se reescribe al gateway para que el
// navegador siga viendo un solo origen (la cookie de refresco, con Path=/api/auth, funciona sin CORS). En
// contenedores el gateway ya enruta `/api` y esta regla no se alcanza.
const GATEWAY_URL = process.env['GATEWAY_URL'] ?? 'http://localhost:8080';

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: new URL('../../', import.meta.url).pathname,
  poweredByHeader: false,
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${GATEWAY_URL}/api/:path*` }];
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default config;
