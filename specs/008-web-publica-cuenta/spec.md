# Feature Specification: Web pública y cuenta

**Feature Branch**: `008-web-publica-cuenta`

**Created**: 2026-11-28

**Status**: Draft

**Input**: User description: "Web pública y cuenta (apps/web): inicio, catálogo con búsqueda y filtros, detalle del curso, registro, verificación de correo, inicio y cierre de sesión, recuperación de contraseña y verificación pública de certificados. Next.js App Router, Tailwind, componentes accesibles (WCAG 2.1 AA), responsive desde 360 px, interfaz en español, ISR en catálogo y detalle, estados de carga, vacío y error, consumo de la API por el gateway; Playwright para los flujos E2E de esta parte."

## Decisiones autónomas

- **DA-001 Todo pasa por el gateway.** El navegador llama a `/api/<servicio>/…` del mismo origen; en desarrollo, `next.config` reescribe `/api/*` al gateway (`GATEWAY_URL`). Los componentes de servidor usan `GATEWAY_INTERNAL_URL`. Así la cookie `refresh_token` (Path `/api/auth`, SameSite=Strict) funciona sin CORS.
- **DA-002 Sesión en memoria del cliente.** El token de acceso (15 min) vive solo en memoria de `AuthProvider`; al cargar la página se restaura con `POST /api/auth/refresh` (cookie HttpOnly). Nunca se guarda en `localStorage`.
- **DA-003 Catálogo y detalle con datos cacheados 60 s.** Las páginas de catálogo y de inicio son dinámicas (usan `searchParams`) pero sus `fetch` usan `revalidate: 60`; el detalle `/cursos/[slug]` usa `revalidate = 60` (ISR bajo demanda, sin pre-render en el build para no depender del backend al construir).
- **DA-004 Filtros con un formulario GET** (funciona sin JavaScript, enlaces compartibles y accesibles); precios en soles en la interfaz y céntimos en la API.
- **DA-005 Redirección segura.** El parámetro `next` solo admite rutas internas que empiecen por `/` y no por `//` (sin redirección abierta).
- **DA-006 Mensajes de error del servidor en español** se muestran tal cual (la API ya responde en español); los errores de red muestran un aviso genérico con la opción de reintentar.
- **DA-007 E2E hermético.** Los flujos de esta parte se prueban con Playwright contra un gateway simulado (`e2e/fake-gateway.mjs`) para que sean rápidos y deterministas; los 6 flujos con el sistema completo son de la spec 009.
- **DA-008 Accesibilidad verificada automáticamente** con axe (WCAG 2.1 A/AA) en las páginas clave, más comprobación de 360 px sin desplazamiento horizontal.
- **DA-009 Compra e inscripción** se inician desde el detalle con un botón que lleva a `/comprar/{slug}` (spec 009); si no hay sesión, a `/ingresar?next=…`.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Explorar el catálogo y ver un curso (Priority: P1) 🎯 MVP

Cualquier visitante ve el inicio con los cursos más recientes y las categorías, busca y filtra el catálogo, y abre el detalle de un curso con su temario, valoración y precio o ventana gratuita.

**Acceptance Scenarios**:

1. **Given** cursos publicados, **When** abro el inicio, **Then** veo cursos recientes, categorías y un acceso al catálogo.
2. **Given** el catálogo, **When** escribo un texto y aplico filtros de categoría, precio, modalidad y valoración, **Then** la URL refleja los filtros y la lista muestra solo lo que coincide, con el total.
3. **Given** una búsqueda sin resultados, **When** se aplica, **Then** veo un mensaje claro y un enlace para limpiar los filtros.
4. **Given** un curso, **When** abro su detalle, **Then** veo descripción, docente, categoría, duración, precio o ventana gratuita con su estado, valoración, reseñas y el temario por secciones.
5. **Given** un curso inexistente, **When** abro su URL, **Then** veo una página 404 en español.
6. **Given** que el catálogo no responde, **When** abro el catálogo, **Then** veo un estado de error con un botón para reintentar; mientras carga, un esqueleto.

### User Story 2 - Crear mi cuenta y verificar mi correo (Priority: P1)

Me registro con nombre, correo y contraseña, recibo el aviso de revisar mi correo, puedo pedir que reenvíen el enlace y verifico el correo con el enlace.

**Acceptance Scenarios**:

1. **Given** datos válidos, **When** me registro, **Then** veo "revisa tu correo" con la opción de reenviar.
2. **Given** datos inválidos (contraseña de menos de 10 caracteres, correo mal escrito), **When** envío, **Then** veo errores junto a cada campo, en español y asociados al campo para lectores de pantalla.
3. **Given** un correo ya registrado, **When** me registro, **Then** veo el mensaje del servidor sin perder lo escrito.
4. **Given** el enlace de verificación, **When** lo abro, **Then** veo "correo verificado" con un enlace para iniciar sesión; si venció, veo cómo pedir uno nuevo.

### User Story 3 - Iniciar y cerrar sesión, recuperar la contraseña (Priority: P1)

Inicio sesión, veo mi nombre en la cabecera, cierro la sesión y, si olvidé la contraseña, la restablezco con el enlace del correo.

**Acceptance Scenarios**:

1. **Given** credenciales válidas, **When** inicio sesión, **Then** vuelvo a donde iba (`next` seguro) y la cabecera muestra mi nombre y "Salir".
2. **Given** credenciales erróneas o cuenta bloqueada, **When** inicio sesión, **Then** veo el mensaje del servidor y, si está bloqueada, cuánto esperar.
3. **Given** una sesión abierta, **When** recargo la página, **Then** sigue abierta (se restaura por la cookie); **When** salgo, **Then** la sesión se cierra.
4. **Given** mi correo, **When** pido recuperar la contraseña, **Then** veo siempre el mismo aviso (sin revelar si la cuenta existe).
5. **Given** el enlace de restablecimiento, **When** defino una contraseña válida y coincidente, **Then** veo la confirmación y puedo iniciar sesión.

### User Story 4 - Verificar un certificado (Priority: P2)

Cualquier persona escribe un código (o abre el QR) y ve si el certificado es auténtico, con el nombre, el curso, el docente y las fechas.

**Acceptance Scenarios**:

1. **Given** un código válido, **When** lo abro, **Then** veo "Certificado auténtico" con los datos.
2. **Given** un código inexistente o con datos alterados, **When** lo abro, **Then** veo "No se pudo verificar" sin revelar más.
3. **Given** el formulario de `/verificar`, **When** escribo el código (con o sin guiones, en minúsculas), **Then** voy a su página.

## Requirements _(mandatory)_

- **FR-001**: La interfaz MUST estar en español, ser responsive desde 360 px sin desplazamiento horizontal y cumplir WCAG 2.1 AA (etiquetas, foco visible, contraste, navegación por teclado, enlace "saltar al contenido", `aria-live` para estados, errores asociados a campos).
- **FR-002**: El catálogo MUST ofrecer búsqueda y filtros por categoría, precio, modalidad y valoración, orden y paginación, con la URL como fuente de verdad.
- **FR-003**: Catálogo, inicio y detalle MUST mostrar estados de carga, vacío y error.
- **FR-004**: El detalle MUST mostrar temario, reseñas, valoración, precio o ventana gratuita y el docente.
- **FR-005**: Registro, verificación, inicio y cierre de sesión, recuperación y restablecimiento MUST consumir la API de `auth` por el gateway y mostrar sus errores en español.
- **FR-006**: El token de acceso MUST vivir solo en memoria; la sesión se restaura con la cookie de refresco.
- **FR-007**: La verificación pública de certificados MUST funcionar sin sesión, normalizando el código.
- **FR-008**: Los parámetros `next`, `token` y `q` MUST validarse (sin redirección abierta ni XSS).
- **FR-009**: Cabeceras de seguridad básicas (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`).

## Success Criteria _(mandatory)_

- **SC-001**: Todas las páginas clave pasan la revisión automática de axe (WCAG 2.1 A/AA) sin violaciones.
- **SC-002**: A 360 px de ancho ninguna página tiene desplazamiento horizontal.
- **SC-003**: Los flujos de registro → verificación → inicio y cierre de sesión → recuperación se completan en las pruebas E2E.
- **SC-004**: El catálogo responde desde la caché de datos de Next (60 s) sin llamar al backend en cada visita.
- **SC-005**: Ningún secreto ni token se guarda en el almacenamiento del navegador.

## Assumptions

- El gateway sirve la web en `/` y las API en `/api/<servicio>`.
- El checkout, "Mis cursos", el reproductor y los certificados propios son de la spec 009.
