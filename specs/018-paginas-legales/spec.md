# Spec 018 — Páginas legales para vender en Perú

**Estado**: implementada (sin desplegar) · **Creada**: 2026-12-11 · **Rama**: `017-incorporacion-docentes` (se trabaja encima de la 017)

## Contexto

Para vender cursos en Perú y para que Culqi apruebe el comercio en producción, el sitio necesita publicar sus
condiciones, su política de datos personales y un Libro de Reclamaciones virtual. Los datos de la empresa los completa
la dueña del proyecto: el sitio usa los marcadores **[RAZÓN SOCIAL]**, **[RUC]** y **[DIRECCIÓN]** (y
**[CORREO DE CONTACTO]**) en un solo archivo de configuración.

## Historias

### US1 — Leer los términos y la política de privacidad (P1)

Cualquier visitante abre «Términos y condiciones» y «Política de privacidad» desde el pie de página y desde el checkout.

- Términos: quién vende (razón social, RUC, dirección), cuentas, compra en soles por Culqi, acceso a los cursos
  (de pago y gratuitos por tiempo limitado), «Próximamente», certificados, asistente IA, propiedad intelectual,
  devoluciones y reclamos (remiten al Libro de Reclamaciones), cambios a los términos y ley aplicable.
- Privacidad (Ley 29733 y su reglamento): responsable del banco de datos, datos que se tratan y para qué, base legal
  (consentimiento y ejecución del contrato), destinatarios y transferencias (pasarela de pago, nube, correo, IA),
  plazo de conservación, seguridad, derechos ARCO y cómo ejercerlos, y la vía ante la Autoridad Nacional de Protección
  de Datos Personales. Las tarjetas nunca pasan por el sitio.

### US2 — Registrar un reclamo o una queja (P1)

Un consumidor, con o sin cuenta, llena el Libro de Reclamaciones virtual.

- Campos (D.S. 011-2011-PCM y modificatorias): datos del consumidor (nombre, tipo y número de documento, domicilio,
  teléfono, correo; madre, padre o apoderado si es menor de edad), bien contratado (producto o servicio, monto y
  descripción), tipo (**reclamo** o **queja**, con su definición), detalle y pedido, y la aceptación del contenido.
- Al enviar, recibe una **hoja con número correlativo** (`000001-2026`), la fecha y todo lo que escribió, y una
  **copia por correo**. El formulario muestra los datos del proveedor y la leyenda de que el proveedor responde en un
  plazo no mayor a 15 días hábiles y de que reclamar no impide acudir a otras vías ni al INDECOPI.
- La numeración es correlativa, sin huecos ni duplicados aunque lleguen reclamos a la vez, y reinicia cada año.
- Los reclamos no se editan ni se borran (registro de solo anexar). Hay un límite de envíos por IP.

### US3 — La Dirección consulta el registro (P1)

La Dirección ve en `/direccion/reclamaciones` todos los reclamos y quejas, del más reciente al más antiguo, con su
número, fecha, tipo, consumidor y detalle, y el día límite de respuesta (15 días hábiles, sin contar sábados ni
domingos). Nadie más lo ve.

### US4 — Enlaces visibles (P1)

El pie de página de todas las páginas muestra la razón social, el RUC y los tres enlaces. El checkout muestra
«Al pagar aceptas los Términos y condiciones y la Política de privacidad» y el enlace al Libro de Reclamaciones.

## Requisitos

- **FR-001**: Las páginas `/terminos`, `/privacidad` y `/libro-de-reclamaciones` son públicas, en español y pasan axe.
- **FR-002**: Los datos de la empresa salen de un solo módulo con los marcadores, para completarlos una vez.
- **FR-003**: El reclamo se valida en el servidor (longitudes, correo, documento según su tipo, monto ≥ 0, menor de
  edad ⇒ apoderado obligatorio) y responde los errores en español.
- **FR-004**: Número correlativo por año, único y sin huecos, asignado en la misma transacción que guarda el reclamo.
- **FR-005**: La copia por correo sale por el outbox (`complaint.filed`) y la envía notification-worker; un fallo de
  correo no deshace el reclamo.
- **FR-006**: Solo la Dirección lee el registro (`GET /director/complaints`, paginado por cursor).
- **FR-007**: El registro es de solo anexar (disparador que rechaza `UPDATE` y `DELETE`).

## Fuera de alcance

Responder el reclamo desde el sistema (la respuesta se envía por correo fuera de la plataforma), adjuntar archivos y
la versión en papel. El texto legal es una base: conviene que lo revise un abogado antes de producción.
