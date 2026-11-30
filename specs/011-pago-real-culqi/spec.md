# Feature Specification: Pago real con Culqi

**Feature Branch**: `feat/culqi-real`

**Created**: 2026-11-30

**Status**: Draft

**Input**: User description: "Pago real con Culqi (modo integración): el estudiante paga un curso con tarjeta o Yape mediante el checkout de Culqi (la tarjeta nunca pasa por nuestros servidores); el backend de compra cobra con la llave secreta tras el puerto de pasarela, con idempotencia propia y sin reintentos a ciegas; maneja pago aprobado, autenticación 3DS y rechazos con mensajes claros en español; el aviso (webhook) de Culqi no está firmado, así que se re-consulta a Culqi y solo se confía en esa respuesta; la web muestra procesando, 3DS, éxito (curso matriculado) y error; el modo falso sigue disponible para CI y pruebas e2e; selección por `PAYMENT_GATEWAY=culqi|fake`."

Referencia técnica verificada: `docs/culqi-referencia.md`. Extiende la spec 003 (compra e inscripción) y la 009 (web del estudiante).

## Decisiones autónomas

- **DA-001 Checkout Custom de Culqi, no el v4.** El v4 está anunciado como obsoleto. Se habilitan solo tarjeta y Yape; sin órdenes (PagoEfectivo, billeteras, cuotas quedan fuera). El navegador usa únicamente la llave pública y entrega al servidor solo el identificador del token (PCI: ningún dato de tarjeta o Yape toca nuestros servicios).
- **DA-002 Culqi no ofrece idempotencia nativa.** La garantía de "un solo cargo" es nuestra: se reutilizan las tres capas del ADR-017 (clave en Redis con `SET NX`, índices únicos en PostgreSQL) y se añade que un token se usa **una sola vez**. Un cargo con resultado desconocido nunca se reintenta: se consulta (conciliación).
- **DA-003 El webhook de Culqi no está firmado.** El aviso no se cree por sí mismo: se descarta el HMAC propio y se re-consulta a Culqi con la llave secreta; solo la respuesta de Culqi decide. Se procesa una sola vez por `event.id` aunque el aviso llegue repetido.
- **DA-004 El pago con tarjeta o Yape es síncrono.** El resultado llega en la respuesta del cargo; el webhook es respaldo y conciliación. Si el banco exige 3DS (respuesta 200 con `action_code: REVIEW`) el pago queda pendiente y el navegador completa la autenticación.
- **DA-005 Referencia por `metadata`.** Cada cargo lleva el id del pago de la plataforma en `metadata`; sirve para conciliar y para verlo en el CulqiPanel. Como Culqi no filtra la lista por metadata, la búsqueda de un cargo de resultado desconocido se resuelve con un identificador guardado o con el listado acotado por fechas (a decidir en el plan).
- **DA-006 Modo falso intacto.** `PAYMENT_GATEWAY=fake` sigue siendo el valor de CI, pruebas de integración y e2e; CI nunca llama a Culqi. Solo se admiten llaves `*_test_` salvo despliegue a producción explícito.
- **DA-007 Las llaves no se versionan.** Viven solo en variables de entorno (`.env` local); la pública llega a la web por configuración de ejecución, no por código.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - El estudiante paga con tarjeta y queda matriculado (Priority: P1) 🎯 MVP

Un estudiante con sesión elige un curso de pago, pulsa "Pagar", ve el formulario seguro de Culqi, ingresa una tarjeta de prueba aprobada y, al terminar, ve que el pago fue exitoso y el curso aparece entre sus cursos.

**Why this priority**: es el valor completo del módulo; sin él no hay pago real.

**Independent Test**: con llaves de integración y la tarjeta de venta exitosa de la documentación, comprar un curso y comprobar el cargo en el CulqiPanel (entorno de integración) y la matrícula.

**Acceptance Scenarios**:

1. **Given** un estudiante y un curso de pago, **When** pulsa "Pagar", **Then** se abre el formulario de Culqi con el monto en soles y los métodos tarjeta y Yape.
2. **Given** el formulario abierto, **When** ingresa una tarjeta aprobada, **Then** la pantalla muestra "Procesando tu pago" y, al aprobarse, "Pago exitoso" con acceso al curso, ya matriculado.
3. **Given** un pago aprobado, **When** el estudiante abre "Mis cursos", **Then** el curso aparece y su avance está disponible.
4. **Given** el formulario, **When** se inspecciona el tráfico hacia nuestros servicios, **Then** nunca viaja el número de tarjeta ni el CVV, solo el identificador del token.
5. **Given** un curso con cupón válido, **When** paga, **Then** se cobra el monto con descuento (la regla de precios de la spec 003 no cambia).

---

### User Story 2 - El estudiante entiende por qué falló y puede reintentar (Priority: P1)

Si la tarjeta es rechazada (fondos insuficientes, robada, CVV incorrecto, etc.) o ocurre un error, el estudiante ve un mensaje claro en español, no se le matricula, no se le cobra, y puede intentar de nuevo con otro medio.

**Why this priority**: sin esto, el estudiante no sabe si pagó; es parte del núcleo del pago.

**Independent Test**: pagar con las tarjetas de error de la documentación y verificar mensaje, ausencia de matrícula y posibilidad de reintento.

**Acceptance Scenarios**:

1. **Given** una tarjeta con fondos insuficientes, **When** paga, **Then** ve "La tarjeta no tiene fondos suficientes" (o equivalente), sin matrícula.
2. **Given** una tarjeta rechazada por otro motivo, **When** paga, **Then** ve un mensaje claro sin detalles internos de Culqi.
3. **Given** un rechazo, **When** pulsa "Intentar de nuevo", **Then** puede abrir el formulario y pagar sin quedar bloqueado.
4. **Given** una falla de red o de Culqi, **When** el resultado se desconoce, **Then** ve "Estamos confirmando tu pago, no lo repitas" y el sistema lo concilia.

---

### User Story 3 - Un doble clic produce un solo cargo (Priority: P1)

Si el estudiante pulsa dos veces, reenvía la petición o refresca durante el pago, solo se genera un cargo y una matrícula.

**Why this priority**: un cobro duplicado es el peor fallo del módulo (ADR-017).

**Independent Test**: enviar dos solicitudes simultáneas del mismo pago y comprobar un único cargo en el CulqiPanel y una única matrícula.

**Acceptance Scenarios**:

1. **Given** un pago en curso, **When** llega una segunda solicitud del mismo pago (doble clic o reintento), **Then** devuelve el mismo resultado sin crear otro cargo.
2. **Given** un token ya usado, **When** se reenvía, **Then** no se vuelve a cobrar.
3. **Given** un resultado desconocido, **When** se concilia, **Then** el cargo se consulta, nunca se repite a ciegas.

---

### User Story 4 - El estudiante paga con Yape (Priority: P2)

Elige Yape en el formulario, ingresa el celular y el código de aprobación, y el flujo termina igual que con tarjeta.

**Why this priority**: método habitual en Perú; reutiliza el mismo flujo.

**Independent Test**: con el celular de prueba de la documentación y un código de 6 dígitos, completar la compra.

**Acceptance Scenarios**:

1. **Given** el formulario abierto, **When** elige Yape y confirma con el celular y código de prueba, **Then** el cargo se aprueba y queda matriculado.
2. **Given** un código inválido o vencido, **When** confirma, **Then** ve un mensaje claro y puede reintentar.

---

### User Story 5 - El estudiante completa la autenticación 3DS (Priority: P2)

Cuando el banco exige verificación adicional, el estudiante la completa dentro del flujo y el pago se resuelve sin salir de la plataforma.

**Why this priority**: muchos emisores lo exigen; sin esto esos pagos quedarían colgados.

**Independent Test**: pagar con una tarjeta de prueba de 3DS (correo de revisión de la documentación) y verificar el estado "Verificando con tu banco" y el desenlace.

**Acceptance Scenarios**:

1. **Given** una tarjeta que exige 3DS, **When** paga, **Then** ve "Verificando con tu banco" y se le presenta la autenticación.
2. **Given** la autenticación completada, **When** se confirma, **Then** el pago se aprueba y queda matriculado.
3. **Given** la autenticación fallida o abandonada, **When** vence el plazo, **Then** el pago se marca como no completado y puede reintentar.

---

### User Story 6 - Confirmación por aviso (webhook) sin confiar en él (Priority: P2)

Culqi avisa del resultado de un cargo; la plataforma verifica con Culqi y actualiza el pago aunque el estudiante haya cerrado el navegador. Un aviso falso o repetido no tiene efecto.

**Why this priority**: robustez y conciliación; protege contra avisos falsificados.

**Independent Test**: enviar un aviso inventado (sin cargo real) y uno real repetido; verificar que el falso se ignora y el real se procesa una sola vez.

**Acceptance Scenarios**:

1. **Given** un aviso de cargo exitoso, **When** llega, **Then** la plataforma consulta a Culqi y, si el cargo existe y está pagado, confirma el pago y matricula.
2. **Given** un aviso que dice "pagado" pero Culqi no lo confirma, **When** llega, **Then** no cambia nada y se registra la alerta.
3. **Given** el mismo aviso repetido, **When** llega otra vez, **Then** no genera efectos duplicados.
4. **Given** un cuerpo mal formado, **When** llega, **Then** responde sin error interno y sin efectos.

---

### User Story 7 - Operación: elegir la pasarela y pasar a producción (Priority: P3)

Quien opera la plataforma elige `fake` o `culqi` con una variable, usa llaves de integración en desarrollo y pasa a producción cambiando llaves y registrando el aviso con el dominio real.

**Why this priority**: sin esto el despliegue es arriesgado, pero no bloquea el pago en sí.

**Independent Test**: arrancar con cada valor; con `culqi` sin llaves el servicio no arranca y lo explica sin imprimir valores.

**Acceptance Scenarios**:

1. **Given** `PAYMENT_GATEWAY=fake`, **When** corren las pruebas, **Then** ningún componente llama a Culqi.
2. **Given** `PAYMENT_GATEWAY=culqi` sin llaves, **When** arranca, **Then** falla con un mensaje que nombra la variable pero no su valor.
3. **Given** el README del servicio de compra, **When** se sigue, **Then** explica el paso a producción (llaves, aviso con dominio real).

### Edge Cases

- Cargo aprobado en Culqi pero la respuesta no llega: el pago queda pendiente y la conciliación lo recupera, sin segundo cargo.
- Token vencido o ya usado: error claro, sin cobro.
- Dos pestañas pagando el mismo curso: solo un pago pendiente por estudiante y curso (spec 003).
- Curso gratuito o ya matriculado: no se abre el formulario.
- Monto fuera del rango admitido por Culqi o precio inválido: se rechaza antes de cobrar.
- Llave de producción en un entorno de desarrollo: el servicio lo detecta y se niega a arrancar.
- Reembolsos y devoluciones: fuera de alcance.
- Culqi no disponible en la consulta del aviso: se reintenta después sin marcar el pago como fallido.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: El sistema MUST permitir pagar un curso de pago con tarjeta o Yape mediante el formulario seguro de Culqi.
- **FR-002**: Los datos de tarjeta o Yape MUST NOT pasar por ningún servicio propio, ni registrarse, ni guardarse; solo el identificador del token.
- **FR-003**: El cobro MUST hacerse desde el servidor con la llave secreta, por el monto en soles que fija el servidor (nunca el que envía el navegador).
- **FR-004**: Cada cargo MUST llevar la referencia del pago de la plataforma para conciliar y verlo en el CulqiPanel.
- **FR-005**: El sistema MUST garantizar un solo cargo por pago aunque haya reintentos, doble clic o solicitudes concurrentes.
- **FR-006**: Un cargo con resultado desconocido MUST NOT reintentarse; MUST consultarse hasta conocer su desenlace.
- **FR-007**: Un token de pago MUST usarse como máximo una vez para crear un cargo; la única excepción es el reenvío del mismo cargo con los parámetros de autenticación 3DS, acotado al mismo pago y solo si la autenticación lo exige (se confirma contra las demos oficiales de Culqi).
- **FR-008**: Un cargo aprobado MUST confirmar el pago y matricular al estudiante exactamente una vez.
- **FR-009**: Un cargo rechazado MUST dejar el pago como fallido, sin matrícula, con un mensaje claro en español que no revele detalles internos.
- **FR-010**: Cuando el banco exija 3DS, el sistema MUST dejar el pago pendiente y devolver lo necesario para completar la autenticación; al completarse MUST resolver el pago.
- **FR-011**: El sistema MUST aceptar avisos de Culqi, pero MUST NOT confiar en su contenido: MUST re-consultar a Culqi y actuar solo sobre esa respuesta.
- **FR-012**: Cada aviso MUST procesarse como máximo una vez (por su identificador) y los eventos de dominio MUST publicarse sin duplicados.
- **FR-013**: El aviso MUST responderse con rapidez y sin error interno ante cuerpos inválidos o desconocidos.
- **FR-014**: La web MUST mostrar los estados: procesando, verificando con el banco (3DS), éxito (con acceso al curso) y error (con reintento).
- **FR-015**: La web MUST usar únicamente la llave pública y MUST obtenerla por configuración de ejecución.
- **FR-016**: La pasarela MUST elegirse por `PAYMENT_GATEWAY=culqi|fake`; `fake` MUST seguir disponible y ser la única usada por CI y por las pruebas automáticas.
- **FR-017**: Con `culqi`, el servicio MUST validar al arrancar que existan las llaves y que sean del entorno esperado, sin imprimir sus valores.
- **FR-018**: Las llaves MUST NOT estar en el repositorio, en los logs ni en las respuestas.
- **FR-019**: El contrato OpenAPI del servicio de compra MUST describir los cambios (token, 3DS, avisos).
- **FR-020**: La documentación MUST incluir un ADR (sin idempotencia nativa y aviso sin firma ⇒ idempotencia propia y re-consulta) y la guía de paso a producción.

### Key Entities

- **Pago**: intento de compra de un curso por un estudiante: monto, estado (pendiente, aprobado, rechazado, expirado), referencia del cargo en Culqi y motivo si falló (spec 003).
- **Cargo de Culqi**: el cobro en la pasarela, identificado por Culqi y enlazado al pago mediante la referencia en `metadata`.
- **Token de pago**: identificador efímero de un solo uso que representa la tarjeta o el Yape; nunca contiene datos sensibles para nosotros.
- **Aviso (evento) de Culqi**: notificación sin firma de un cambio en un cargo; solo dispara una consulta.
- **Matrícula**: acceso del estudiante al curso, creada una sola vez al aprobarse el pago.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: Un estudiante completa una compra aprobada en menos de 2 minutos desde "Pagar" hasta ver el curso en "Mis cursos".
- **SC-002**: En 100 solicitudes simultáneas del mismo pago se genera 1 cargo y 1 matrícula (0 duplicados).
- **SC-003**: El 100 % de los rechazos de las tarjetas de prueba de la documentación muestran un mensaje en español y ninguna matrícula.
- **SC-004**: 0 datos de tarjeta o Yape aparecen en el tráfico hacia nuestros servicios, en los logs y en la base de datos.
- **SC-005**: Un aviso falso o repetido produce 0 cambios de estado y 0 matrículas adicionales.
- **SC-006**: Un pago cuyo resultado se desconoció se resuelve solo en menos de 2 minutos tras volver Culqi.
- **SC-007**: Toda la suite automática pasa en CI sin llamar a Culqi (0 llamadas externas).
- **SC-008**: Pasar a producción requiere cambiar solo las llaves y registrar el aviso con el dominio real (sin cambios de código).

## Assumptions

- Entorno: Culqi en modo integración con llaves `pk_test_`/`sk_test_` guardadas en `.env` local.
- Moneda única: soles (PEN); montos en céntimos, dentro del rango que admite Culqi.
- Los cursos de pago, cupones y la regla de un pago pendiente por estudiante y curso son los de la spec 003.
- Las pruebas de punta a punta con Culqi real son manuales (con evidencia local en `.local-evidencias/`); CI usa la pasarela falsa y respuestas de Culqi simuladas.
- El aviso se recibe en local mediante un túnel temporal (`cloudflared`); quien administra registra la URL en el CulqiPanel.
- Fuera de alcance: reembolsos, PagoEfectivo, billeteras, cuotas, facturación, suscripciones y guardar tarjetas.
