# Feature Specification: Certificados

**Feature Branch**: `005-certificados`

**Created**: 2026-11-28

**Status**: Draft

**Input**: User description: "Certificados (RF-18, RF-19). Al recibir `course.completed` de un curso autorizado se emite automáticamente un certificado PDF con código único y QR; cualquiera lo verifica en una página pública por código; nunca dos certificados para el mismo estudiante y curso."

## Decisiones autónomas

- **DA-001 Datos del certificado congelados al emitir.** Se guardan nombre del estudiante, título del curso y nombre del docente tal como estaban al emitir; el certificado no cambia si luego se edita el curso. Motivo: un certificado es un documento histórico y verificable.
- **DA-002 Nombre del estudiante por la API interna de `auth`** (`GET /internal/users/{id}/profile`, token de servicio, solo `id` y `name`); título y docente por el temario interno del catálogo. Motivo: comunicación solo por API pública/interna o mensajería, nunca por bases ajenas.
- **DA-003 "Curso autorizado" = publicado.** Si el catálogo ya no lo tiene publicado (404) no se emite y se registra; si el catálogo o `auth` no responden, el evento se reintenta.
- **DA-004 PDF en PostgreSQL por defecto.** El servicio es sin estado: el PDF vive en una tabla (`bytea`, ≈ 30 KB). Un adaptador de disco local queda solo para desarrollo y se rechaza en producción.
- **DA-005 Código de 12 caracteres** (`EIS-XXXX-XXXX-XXXX`, alfabeto de 32 símbolos sin ambiguos, 60 bits de entropía) generado con un generador criptográfico; la verificación pública por código no permite enumerar.
- **DA-006 Hash de contenido.** SHA-256 de los datos canónicos del certificado (no del PDF, cuyos bytes pueden variar con metadatos); la verificación recalcula el hash y marca el certificado como no válido si los datos almacenados no coinciden.
- **DA-007 Descarga solo para el dueño.** El PDF lo descarga la persona autenticada dueña del certificado; la verificación pública devuelve solo los datos del certificado (nombre, curso, docente, fechas, hash), sin correo ni identificadores internos.
- **DA-008 Sin revocación** en esta versión (fuera de alcance).

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Recibir mi certificado automáticamente (Priority: P1) 🎯 MVP

Cuando el estudiante completa un curso (evento `course.completed`), el sistema emite un certificado en PDF con su nombre, el curso, el docente, la fecha, un código único y un QR hacia la verificación pública. Nunca se emite dos veces para el mismo estudiante y curso.

**Independent Test**: publicar `course.completed` (una y varias veces, incluso en paralelo): queda un único certificado con su PDF y un único evento `certificate.issued`.

**Acceptance Scenarios**:

1. **Given** un curso publicado y un estudiante, **When** llega `course.completed`, **Then** se emite un certificado con código único, hash y PDF con QR, y se publica `certificate.issued`.
2. **Given** el mismo evento repetido o procesado por dos instancias a la vez, **When** se procesa, **Then** sigue habiendo un solo certificado y un solo `certificate.issued`.
3. **Given** que el catálogo o `auth` no responden, **When** llega el evento, **Then** no se pierde: se reintenta hasta emitir.
4. **Given** un curso que ya no está publicado o una cuenta inexistente, **When** llega el evento, **Then** no se emite, se registra y el evento no bloquea al grupo.
5. **Given** un evento malformado, **When** llega, **Then** se descarta sin detener el consumo.

### User Story 2 - Que cualquiera verifique un certificado por su código (Priority: P1)

Una persona (empleador, otra institución) abre la verificación pública con el código (o el QR) y ve si el certificado es auténtico y sus datos.

**Acceptance Scenarios**:

1. **Given** un código válido, **When** se consulta sin sesión, **Then** responde `valid: true` con nombre, curso, docente, fechas y hash.
2. **Given** un código inexistente o con formato inválido, **When** se consulta, **Then** 404 con el mismo mensaje (no distingue "no existe" de "mal escrito").
3. **Given** datos almacenados alterados, **When** se consulta, **Then** `valid: false`.
4. **Given** un código con minúsculas o espacios, **When** se consulta, **Then** se normaliza.
5. **Given** muchas consultas por segundo, **When** se piden, **Then** la respuesta pública se cachea en el borde por 60 s.

### User Story 3 - Descargar mis certificados (Priority: P2)

El estudiante ve la lista de sus certificados y descarga el PDF de cada uno. Nadie más puede descargarlo.

**Acceptance Scenarios**:

1. **Given** un estudiante con certificados, **When** pide su lista, **Then** ve solo los suyos.
2. **Given** el dueño, **When** pide el PDF, **Then** recibe `application/pdf` válido con el código y el QR.
3. **Given** otro usuario, **When** pide el PDF de un certificado ajeno, **Then** 404.

## Requirements _(mandatory)_

- **FR-001**: El sistema MUST consumir `course.completed` de `progress:events` con un grupo de consumidores (al-menos-una-vez, reclamo de pendientes) y emitir un certificado por (estudiante, curso).
- **FR-002**: El sistema MUST garantizar un único certificado por (estudiante, curso) bajo repetición y concurrencia (índice único) y publicar `certificate.issued` una sola vez (outbox).
- **FR-003**: El certificado MUST llevar un código único de 12 caracteres, un hash SHA-256 del contenido y un PDF con los datos y un QR hacia la verificación pública.
- **FR-004**: El sistema MUST obtener nombre, título y docente por las API internas con token de servicio y reintentar ante indisponibilidad.
- **FR-005**: El sistema MUST ofrecer verificación pública por código sin sesión, con respuesta idéntica para códigos inexistentes y mal formados, y detectar alteración por hash.
- **FR-006**: El sistema MUST permitir al dueño listar y descargar sus certificados, y a nadie más.
- **FR-007**: El almacenamiento del PDF MUST ir detrás de un puerto con adaptador de base de datos (por defecto) y de disco (solo desarrollo).
- **FR-008**: Mensajes en español; `openapi.yaml`; `GET /health`; sin estado en la instancia.

## Success Criteria _(mandatory)_

- **SC-001**: Bajo 100 repeticiones concurrentes del mismo `course.completed` queda exactamente 1 certificado y 1 evento.
- **SC-002**: El certificado se emite en menos de 10 s desde que se publica `course.completed`.
- **SC-003**: El 95 % de las verificaciones públicas responde en menos de 300 ms.
- **SC-004**: El 100 % de los certificados emitidos se verifica como válido; ninguno se puede descargar por otra persona.

## Assumptions

- La página pública de verificación (`/verificar/{código}`) y la descarga son de la spec 008/009; aquí están las API y el QR apunta a `PUBLIC_WEB_URL`.
- Las notificaciones de "certificado emitido" las envía la spec 007 al consumir `certificate.issued`.
