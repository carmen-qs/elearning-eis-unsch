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

## Incorporación de docentes (spec 017)

- `/ensena`: postular como docente (con sesión) y ver el estado de la solicitud.
- `/invitacion/[token]`: aceptar una invitación, creando la cuenta o con la sesión del mismo correo.
- `/direccion/docentes`: solicitudes, invitaciones (enviar, reenviar, revocar), docentes (quitar el rol) e historial
  con las pestañas Docentes y Cursos.
- `/direccion/cursos` y `/direccion/cursos/[id]`: todos los cursos; transferir, publicar, pasar a «Próximamente» o
  retirar con motivo. En `/direccion/revision` un cambio de un curso vivo se revisa con su video y subtítulos.
- Los cursos en «Próximamente» llevan la etiqueta en el catálogo y el detalle, sin botón de compra.

## Sistema de diseño (spec 014, [ADR-023](../../docs/adr/ADR-023-sistema-de-diseno-y-modo-oscuro.md))

- **Tokens**: todos los colores son variables de `src/app/globals.css` (`--bg`, `--surface`, `--ink`, `--muted`,
  `--primary`, `--link`, `--gold`, `--progress`, `--cite-*`, `--warn-*`, `--cat-*`) con valores para oscuro
  (por defecto) y claro. Úsalas con las clases de Tailwind (`bg-surface`, `text-ink`, `text-muted`, `bg-primary`,
  `rounded-card`, `font-heading`…). **No escribas colores fijos** (`bg-blue-600`, `#fff`) en las pantallas.
- **Componentes** en `src/components/ui.tsx`: `Button` (y `buttonClass`, `secondaryButtonClass`…), `Card`,
  `Chip`, `Badge`, `Alert`, `Field`, `ProgressBar`, `PageTitle`.
- **Tema**: `src/lib/theme.ts` (oscuro por defecto, elección en `localStorage` `eis-tema`, sin parpadeo) y
  `ThemeToggle` en el encabezado. Una región siempre oscura lleva `data-theme="dark"`.
- **Categorías**: `categoryStyle(slug)` y `categoryPhoto(slug)` en `src/lib/category-style.ts`; las fotos están en
  `public/img/categorias/` (WebP de 150 KB como máximo) y sus créditos en `public/CREDITS.md`.
- **Hero**: `DotField` y `RotatingWord` respetan el movimiento reducido y se pausan con la pestaña oculta o fuera
  de pantalla (≈5 % de un núcleo animando).

Para añadir una pantalla: compón con los componentes de `ui.tsx` y clases de tokens, y agrega su ruta a la
prueba axe de `e2e/` (corre en claro y oscuro). Si hace falta un color nuevo, créalo como token en ambos modos.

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

### E2E de sistema con video (spec 015)

`e2e/sistema/video.spec.ts` recorre subir → procesar → reproducir → subtítulos → preguntar al asistente contra la pila
local real (MinIO y transcriptor falso, sin servicios externos) y comprueba que MinIO rechaza el video sin firma. No
corre con `pnpm e2e` ni en CI:

```bash
pnpm infra:apps:up                         # con VIDEO_SIGNER=s3, CAPTIONS_PROVIDER=storage, TRANSCRIBER=fake
pnpm --filter @eis/web e2e:sistema         # SISTEMA_URL (predeterminado http://localhost:8080)
```

Necesita, como variables de entorno (sin valores en el repositorio): `SISTEMA_DOCENTE_EMAIL`,
`SISTEMA_DOCENTE_PASSWORD`, `SISTEMA_ALUMNO_EMAIL`, `SISTEMA_ALUMNO_PASSWORD`, `SISTEMA_CURSO_ID`, `SISTEMA_CURSO_SLUG`
y `SISTEMA_CLASE_ID` (un curso publicado de la docente con el alumno inscrito). Sin ellas, la prueba se omite.

`e2e/sistema/demo-fase-a.spec.ts` (spec 017) verifica los datos demo de la fase A después de
`scripts/demo/fase-a-docentes.mjs`: 3 cursos con 3 docentes, la docente anterior en ninguna página ni certificado, y
que una segunda ejecución del script no cambia nada. Usa las mismas variables que el script (`DEMO_TEACHER_*`,
`DEMO_OLD_TEACHER_NAME`); sin ellas, se omite.
