# web

Web pública y de cuenta (Next.js App Router, React 19, Tailwind 4). Diseño en
[`specs/008-web-publica-cuenta/`](../../specs/008-web-publica-cuenta/). Interfaz en español, WCAG 2.1 AA y responsive
desde 360 px.

## Páginas

`/` (inicio), `/cursos` (catálogo con búsqueda, filtros y paginación), `/cursos/[slug]` (detalle con temario y reseñas),
`/registro`, `/verificar-correo`, `/ingresar`, `/recuperar`, `/restablecer`, `/verificar` y `/verificar/[codigo]`
(verificación pública de certificados).

## Área del estudiante (spec 009)

`/comprar/[slug]` (cupón, tarjetas de prueba, idempotencia, pago pendiente), `/mis-cursos`, `/aprender/[slug]?clase=…`
(reproductor HLS con retoma y latidos de 15 s, temario con progreso y asistente de IA por SSE con citas que mueven el
video), `/mis-compras` y `/mis-certificados` (descarga del PDF). Todo exige sesión y vuelve al ingreso con `next`.

## Docente y Dirección (spec 010)

- `/docente`, `/docente/nuevo`, `/docente/[courseId]`: borradores, temario, video por clase, envío a revisión y
  estadísticas agregadas (sin nombres de estudiantes). Rol docente o Dirección (`RequireRole`).
- `/direccion` (métricas), `/direccion/revision`, `/categorias`, `/cupones`, `/resenas`, `/seguridad`: solo Dirección.
  La autorización real siempre la hace el backend; la web solo oculta lo que no corresponde.

## Cómo habla con el backend

- El navegador llama a `/api/<servicio>/…` **del mismo origen**. En desarrollo `next.config.ts` reescribe `/api/*` al
  gateway (`GATEWAY_URL`, por defecto `http://localhost:8080`); los componentes de servidor usan `GATEWAY_INTERNAL_URL`.
- El token de acceso (15 min) vive solo en memoria; la sesión se restaura con la cookie HttpOnly de refresco
  (`POST /api/auth/refresh`). Nada va a `localStorage`.
- Catálogo e inicio usan datos cacheados 60 s (`fetch` con `revalidate`); el detalle usa ISR bajo demanda
  (`revalidate = 60`); el build no necesita el backend.

## Desarrollo y pruebas

```bash
pnpm infra:up && pnpm dev                 # web en :3000 con /api reescrito al gateway
pnpm --filter @eis/web test               # utilidades (Vitest)
pnpm --filter @eis/web exec playwright install chromium   # una vez
pnpm --filter @eis/web e2e                # E2E + axe, escritorio y 360 px, contra un gateway simulado
```

El E2E de esta spec es hermético (`e2e/fake-gateway.mjs`); los flujos con el sistema completo son de la spec 009.
