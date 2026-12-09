# Feature Specification: Despliegue en AWS y Cloudflare

**Feature Branch**: `013-despliegue-aws-cloudflare`

**Created**: 2026-12-09

**Status**: Draft

**Input**: User description: "Desplegar la plataforma completa (web, gateway y los 7 servicios) en AWS us-east-1 con dominio público https://elearning.kawsayyuyay.site detrás de Cloudflare (DNS con proxy, CDN, SSL Full strict activado a mano). Infraestructura como código que se crea y se destruye con un comando, con costo estimado y aprobado antes de crear; tags Project=elearning-eis y Environment=demo; solo el perfil AWS `elearning`, sin tocar el proyecto kawsay ni el Worker existente en la zona. Servicios sin estado escalables con balanceador, salud y autoescalado con tope; Postgres 16 + pgvector vía PgBouncer; Redis 7 administrado; secretos en un gestor de la nube; migraciones y semillas controladas; imágenes en un registro, ai-assistant con el modelo e5 incluido; CI/CD con OIDC y despliegue manual; Basic Auth opcional del webhook de Culqi; límite de peticiones en el borde para el webhook; prueba de humo; runbook en español; evidencias locales. Fuera de alcance: observabilidad y k6 en la nube (spec 014)."

Fuente: `docs/propuesta-v2.md` (3.7.4 despliegue, 3.9 decisiones, 3.10 caché, 3.11.2 CI/CD; RNF-13), ADR-010 (Cloudflare) y ADR-011 (ECS Fargate + Terraform). Cierra los pendientes anotados en las specs 011 (webhook) y 012 (modelo e5).

## Decisiones autónomas

- **DA-001 Un solo nombre público.** Toda la plataforma vive en `elearning.kawsayyuyay.site`: la web en `/` y la API en `/api/<servicio>` a través del gateway, como en local. Se descarta el par `app`/`api` de la propuesta: un subdominio de primer nivel lo cubre el certificado gratuito de Cloudflare y evita CORS.
- **DA-002 Encendido solo para pruebas y sustentación.** El entorno es `demo`: se crea, se usa y se destruye completo. Nada queda encendido sin que la estudiante lo apruebe, y cada creación va precedida de una estimación de costo por día y por mes.
- **DA-003 Aislamiento en una cuenta compartida.** La cuenta AWS también aloja el proyecto kawsay. Todo recurso de esta spec lleva los tags `Project=elearning-eis` y `Environment=demo` y nombres con el prefijo `elearning-`; ninguna operación lista, modifica ni destruye recursos sin ese tag. En Cloudflare solo se crean o cambian los registros y reglas de `elearning.kawsayyuyay.site`; el Worker existente y los demás registros de la zona no se tocan.
- **DA-004 Certificados PDF en la base de datos.** El servicio de certificados ya guarda el PDF en PostgreSQL (`PDF_STORAGE=database`), que es persistente y compartido entre réplicas; no se añade almacenamiento de objetos para la demo. El disco local queda prohibido en la nube.
- **DA-005 Modelo de embeddings dentro de la imagen.** La imagen de `ai-assistant` trae `Xenova/multilingual-e5-small` (q8) descargado durante el build; ningún contenedor lo baja al arrancar.
- **DA-006 Despliegue y operación manuales, también desde GitHub.** Publicar versiones, ver el estado, encender, apagar y cambiar de nivel o de capacidad se pueden lanzar con botones en la pestaña *Actions* de GitHub, además de la terminal. Nada se dispara solo por un push: cada acción la lanza la estudiante y las que cambian el costo esperan su aprobación en un *environment* protegido. Destruir queda solo en la terminal.
- **DA-009 Fargate Spot en los días de trabajo.** Los contenedores usan capacidad *Spot* (≈ 70 % más barata; AWS puede retirar un contenedor con 2 minutos de aviso y ECS lo reemplaza) en el día a día, y capacidad normal (*on-demand*) para la sustentación, con una sola variable. Los servicios ya terminan ordenadamente con SIGTERM.
- **DA-007 Webhook de Culqi con Basic Auth opcional.** Capa adicional a la re-consulta de ADR-020: si se configuran usuario y contraseña, el aviso sin credenciales correctas se rechaza antes de leer el cuerpo y antes de llamar a Culqi.
- **DA-008 SSL Full (strict) solo para `elearning`, sin tocar la zona.** El modo SSL general de la zona **no se cambia** (afectaría a kawsay). Una *Configuration Rule* de Cloudflare aplica SSL Full (strict) únicamente al hostname `elearning.kawsayyuyay.site`; la crea la estudiante a mano en el panel, con pasos exactos en `quickstart.md` y el runbook, **antes** de que el registro DNS `elearning` exista. El origen presenta un certificado válido para ese nombre.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - La plataforma está en línea con su dominio (Priority: P1) 🎯 MVP

Cualquier persona abre `https://elearning.kawsayyuyay.site`, ve la página de inicio y el catálogo, se registra, inicia sesión y usa la plataforma como en local, por HTTPS y sin advertencias del navegador.

**Why this priority**: es el objetivo 6 de la propuesta y la base de la sustentación y de la spec 014.

**Independent Test**: tras crear el entorno, abrir el dominio desde un navegador y un teléfono, comprobar el candado, recorrer inicio → catálogo → registro → inicio de sesión, y consultar la salud de cada servicio por el gateway.

**Acceptance Scenarios**:

1. **Given** el entorno creado y el DNS propagado, **When** se abre el dominio, **Then** carga la página de inicio por HTTPS con certificado válido y sin contenido mixto.
2. **Given** el entorno en marcha, **When** se consulta `/api/<servicio>/health` para los 7 servicios, **Then** todos responden sano.
3. **Given** una cuenta nueva, **When** se registra, verifica el correo e inicia sesión, **Then** queda en su panel con sesión válida.
4. **Given** un curso publicado con semillas, **When** se recorre el catálogo y el detalle, **Then** se ven los datos y las imágenes; la segunda visita se sirve desde la caché del borde.
5. **Given** una petición por HTTP, **When** llega al borde, **Then** se redirige a HTTPS.
6. **Given** que alguien intenta llegar al origen sin pasar por Cloudflare, **When** envía la petición directa, **Then** no recibe la plataforma.

---

### User Story 2 - Crear, apagar, encender y destruir con costo conocido (Priority: P1)

El entorno no está encendido 24 h. La estudiante ve cuánto cuesta por día encendido (nivel normal y nivel carga), por día apagado y en un ejemplo de 8 días encendido, antes de crearlo. Lo crea con un comando tras aprobarlo, lo **apaga** al terminar cada sesión de trabajo y lo **enciende** al día siguiente con otro comando, sabiendo cuánto sigue costando apagado y cuánto tarda en volver a estar listo. Al final lo destruye por completo, sin dejar recursos que sigan cobrando y sin afectar al proyecto kawsay.

**Why this priority**: RNF-13 y el presupuesto; un recurso olvidado consume los créditos.

**Independent Test**: obtener la estimación, crear, verificar, destruir y luego buscar en la cuenta recursos con el tag `Project=elearning-eis`: no queda ninguno que genere costo, y los recursos de kawsay siguen intactos.

**Acceptance Scenarios**:

1. **Given** la infraestructura descrita en el repositorio, **When** se pide el plan, **Then** se muestra la lista de recursos a crear y una estimación de costo por día y por mes, sin crear nada.
2. **Given** la aprobación explícita, **When** se ejecuta la creación, **Then** el entorno queda listo sin pasos manuales en la consola de AWS.
3. **Given** el entorno creado, **When** se ejecuta la destrucción, **Then** se eliminan todos los recursos con costo; solo pueden quedar los que no cobran (o cobran céntimos) y que se documentan.
4. **Given** cualquier recurso creado, **When** se revisan sus etiquetas, **Then** tiene `Project=elearning-eis` y `Environment=demo`.
5. **Given** la destrucción y una nueva creación, **When** se repite el ciclo, **Then** el resultado es equivalente (reproducible).
6. **Given** el entorno encendido, **When** se ejecuta el comando de apagar, **Then** dejan de cobrar el cómputo y los demás recursos que se puedan detener o retirar, y se informa el costo diario que queda apagado.
7. **Given** el entorno apagado, **When** se ejecuta el comando de encender, **Then** vuelve a estar en línea (prueba de humo en verde) dentro del tiempo documentado y con los datos (usuarios, cursos, compras, certificados) intactos.
8. **Given** el entorno apagado más días de los que el proveedor permite mantener detenida la base de datos, **When** el proveedor la reinicia sola, **Then** el runbook lo advierte y el comando de apagar puede volver a ejecutarse sin efectos secundarios.

---

### User Story 3 - Flujos críticos funcionan en la nube (Priority: P1)

Un estudiante compra un curso con Culqi en sandbox (tarjeta de prueba), accede de inmediato, ve una clase con progreso y le pregunta al asistente IA; un docente y la Dirección entran a sus paneles.

**Why this priority**: demuestra que la arquitectura (pagos, eventos, caché, IA) funciona fuera de la máquina local.

**Independent Test**: ejecutar la prueba de humo posterior al despliegue y un recorrido manual con la tarjeta de prueba de Culqi y una pregunta al asistente.

**Acceptance Scenarios**:

1. **Given** un estudiante con correo verificado, **When** paga con la tarjeta de prueba de Culqi, **Then** el pago se confirma una sola vez y el curso aparece en «Mis cursos».
2. **Given** Culqi envía el aviso a la URL pública del webhook, **When** llega, **Then** se procesa y el estado del pago lo decide la re-consulta a Culqi.
3. **Given** un estudiante inscrito en una clase con transcripción, **When** pregunta al asistente, **Then** recibe respuesta en español con cita del minuto; el primer contenedor nuevo responde sin descargar el modelo.
4. **Given** el estudiante completa un curso, **When** se emite el certificado, **Then** el PDF se descarga y su código se verifica en la página pública, aunque el contenedor que lo emitió ya no exista.
5. **Given** se reemplaza o escala una réplica de cualquier servicio, **When** el usuario sigue navegando, **Then** no pierde la sesión ni datos.

---

### User Story 4 - Webhook de Culqi protegido (Priority: P2)

Quien opera la plataforma configura en el panel de Culqi un usuario y contraseña para el webhook; los avisos falsos se rechazan sin gastar consultas a Culqi, y la ruta está limitada en el borde.

**Why this priority**: la URL pública del webhook queda expuesta a Internet al desplegar.

**Independent Test**: enviar avisos con credenciales correctas, incorrectas, ausentes y con otro esquema; solo el correcto llega a consultar a Culqi. Repetir sin credenciales configuradas: se comporta como hoy.

**Acceptance Scenarios**:

1. **Given** credenciales del webhook sin configurar, **When** llega un aviso, **Then** se procesa como hoy (re-consulta a Culqi).
2. **Given** credenciales configuradas, **When** llega un aviso con usuario y contraseña correctos, **Then** se procesa.
3. **Given** credenciales configuradas, **When** llega un aviso con credenciales incorrectas, ausentes o con otro esquema de autorización, **Then** responde 401 sin leer el cuerpo y sin consultar a Culqi.
4. **Given** cualquier aviso, **When** se revisan los registros, **Then** no aparecen la cabecera de autorización, el usuario ni la contraseña.
5. **Given** una ráfaga de avisos desde una misma IP, **When** supera el límite del borde, **Then** el borde la corta antes de llegar al origen.
6. **Given** el contrato del servicio, **When** se consulta, **Then** documenta el esquema de seguridad opcional y la respuesta 401.

---

### User Story 5 - Publicar una versión nueva sin llaves de larga duración (Priority: P2)

La estudiante lanza a mano el flujo de despliegue en GitHub; este construye las imágenes, las publica y actualiza los servicios en marcha, autenticándose en AWS con credenciales temporales.

**Why this priority**: la propuesta exige CI/CD (3.11.2); sin él cada cambio requiere pasos manuales propensos a error.

**Independent Test**: lanzar el flujo con un cambio visible; la nueva versión queda en línea sin caída; en GitHub no hay llaves de AWS guardadas.

**Acceptance Scenarios**:

1. **Given** el entorno en marcha, **When** se lanza el despliegue manual, **Then** las imágenes se publican con la etiqueta del commit y los servicios pasan a la nueva versión.
2. **Given** una versión nueva que no pasa la verificación de salud, **When** se despliega, **Then** la anterior sigue atendiendo (reversión automática).
3. **Given** los secretos del repositorio, **When** se revisan, **Then** no hay access keys de AWS; la autenticación es temporal y limitada a este proyecto.
4. **Given** el entorno apagado, **When** se lanza el despliegue, **Then** falla con un mensaje claro sin crear infraestructura.
5. **Given** un cambio con migraciones, **When** se despliega, **Then** las migraciones se aplican una sola vez antes de que la nueva versión atienda.
6. **Given** la pestaña *Actions* de GitHub, **When** la estudiante lanza el flujo de operación con la acción `estado`, `encender`, `apagar`, `nivel` o `capacidad`, **Then** las que cambian el costo piden su aprobación antes de ejecutarse y el resultado (incluido el costo diario resultante) queda en el resumen del flujo; `destruir` no está disponible ahí.
7. **Given** el entorno encendido en capacidad Spot, **When** AWS retira un contenedor, **Then** ECS lo reemplaza y el servicio sigue atendiendo con las demás réplicas o vuelve en menos de 3 minutos.

---

### User Story 6 - Runbook y evidencias (Priority: P3)

Cualquier miembro del equipo sigue un runbook en español para crear, verificar, apagar y estimar el costo; las evidencias de cada despliegue quedan en `.local-evidencias/`.

**Why this priority**: necesario para la sustentación y para el capítulo IV del informe.

**Independent Test**: la estudiante abre una terminal nueva de WSL, sin ayuda de la sesión del asistente, y sigue solo el runbook desde cero: estado → encender → prueba de humo → apagar.

**Acceptance Scenarios**:

1. **Given** el runbook, **When** se sigue paso a paso, **Then** cubre requisitos previos, estimación de costo, creación, pasos manuales en Cloudflare y Culqi, verificación, despliegue de versiones, destrucción y problemas comunes.
2. **Given** una terminal nueva y solo el runbook, **When** la estudiante lo sigue sin ayuda de la sesión, **Then** completa el ciclo encender → humo en verde → apagar, y cada duda o paso que faltó se corrige en el runbook.
3. **Given** un despliegue, **When** termina la prueba de humo, **Then** su resultado y capturas quedan en `.local-evidencias/` y nunca en el repositorio.

### Edge Cases

- La validación del certificado del origen o la propagación DNS tarda: la creación espera o el runbook indica cómo reanudar sin duplicar recursos.
- Una creación falla a mitad: se puede reintentar o destruir lo creado sin limpiar a mano.
- La destrucción encuentra recursos con protección (base de datos, registro de imágenes con imágenes): el proceso de destrucción del demo los elimina igual, sin instantánea final con costo, y lo advierte antes.
- El token DNS de Cloudflare venció (vence a los 90 días): la creación falla temprano con un mensaje claro y el runbook explica cómo renovarlo.
- Groq responde 429 en la nube: el chat muestra el mensaje de indisponibilidad (spec 012) sin afectar lo demás.
- Las llaves de integración de Culqi se renuevan: se actualizan solo en el gestor de secretos; la URL del webhook no cambia.
- El autoescalado llega al tope: no se crean más réplicas aunque suba la carga (protege el presupuesto); la alerta de presupuesto sigue activa.
- Un secreto falta en el gestor: el servicio no arranca, la verificación de salud falla y el despliegue no reemplaza la versión anterior.
- Se ejecuta un comando con el perfil `default` (kawsay): las herramientas del proyecto se niegan a operar si la identidad no es `elearning-deployer`.

## Requirements _(mandatory)_

### Functional Requirements

**Infraestructura y costo**

- **FR-001**: Toda la infraestructura MUST estar descrita como código en el repositorio y crearse y destruirse con un comando cada una.
- **FR-002**: Antes de crear o cambiar recursos con costo, el sistema MUST mostrar los recursos a crear y una estimación de costo por día y por mes; la creación MUST requerir aprobación explícita.
- **FR-003**: Todo recurso creado MUST llevar los tags `Project=elearning-eis` y `Environment=demo`.
- **FR-004**: Las herramientas del proyecto MUST operar solo con la identidad `elearning-deployer` (perfil `elearning`, región us-east-1) y MUST negarse con cualquier otra identidad.
- **FR-005**: Ninguna operación MUST modificar ni destruir recursos de otros proyectos de la cuenta ni registros o Workers de la zona de Cloudflare ajenos a `elearning.kawsayyuyay.site`.
- **FR-006a**: MUST existir un comando documentado para **apagar** y otro para **encender** el entorno sin perder los datos persistentes. El plan MUST elegir entre detener o retirar recursos (escalar contenedores a 0, detener la base, retirar lo que no se puede detener) y la destrucción/creación completa, según cuál sea más barato y confiable, y justificarlo. Ambos comandos MUST ser idempotentes.
- **FR-006b**: La estimación de costo MUST mostrar, para capacidad Spot y on-demand: costo por día encendido en nivel normal, costo por día encendido en nivel carga, costo por día apagado, tiempo para volver a estar listo tras encender, y un ejemplo de 8 días encendidos (con el resto del periodo apagado) con su total.
- **FR-006**: La destrucción MUST eliminar todos los recursos que generan costo; los que se conserven (p. ej. el estado de la infraestructura) MUST documentarse con su costo.
- **FR-007**: El entorno MUST tener dos niveles de capacidad seleccionables con una sola variable: **normal** (1 réplica mínima por servicio, base de datos y Redis pequeños en una zona, sin réplica de lectura) para el uso diario y la sustentación, y **carga** (2 réplicas mínimas por servicio y réplica de lectura de la base) solo durante las pruebas de carga de la spec 014. La estimación de costo MUST darse para ambos niveles y en ambos el autoescalado MUST tener un tope máximo por servicio. La desviación frente a la propuesta MUST documentarse en el ADR (FR-037).
- **FR-007a**: La capacidad de los contenedores MUST ser seleccionable con una sola variable: **spot** (por defecto, días de trabajo) u **on-demand** (sustentación y, si se prefiere, pruebas de carga). El runbook MUST indicar cuándo cambiar a on-demand y cuánto cuesta cada una.

**Ejecución de la plataforma**

- **FR-008**: La web, el gateway y los 7 servicios MUST ejecutarse como contenedores sin estado detrás de un balanceador con verificación de salud por servicio; un contenedor no sano MUST ser reemplazado automáticamente.
- **FR-009**: Los servicios MUST escalar horizontalmente según la carga, entre un mínimo y un tope configurados.
- **FR-010**: La base de datos MUST ser PostgreSQL 16 con pgvector; los servicios MUST acceder siempre a través de PgBouncer en modo transacción.
- **FR-011**: Redis 7 MUST ser un servicio administrado, accesible solo desde la red privada de la plataforma.
- **FR-012**: La base de datos, Redis y los servicios internos MUST NOT ser accesibles desde Internet; el origen público MUST aceptar tráfico solo desde Cloudflare.
- **FR-013**: Ningún estado MUST guardarse en el disco local de un contenedor; los certificados PDF MUST persistir en almacenamiento compartido (DA-004).
- **FR-014**: La imagen del asistente IA MUST incluir el modelo de embeddings; un contenedor nuevo MUST responder sin descargarlo.
- **FR-015**: Los registros de todos los servicios MUST quedar centralizados en la nube con retención corta (≤ 7 días) y sin secretos.

**Secretos y configuración**

- **FR-016**: Los secretos (JWT, Culqi, Groq, correo, Cloudflare Stream, credenciales de base de datos y del webhook) MUST guardarse solo en el gestor de secretos de la nube e inyectarse al arrancar; MUST NOT estar en el repositorio, en las imágenes ni en el estado legible de la infraestructura sin protección.
- **FR-017**: Para comprobar un secreto MUST mostrarse solo su prefijo y longitud.
- **FR-018**: Los adaptadores falsos (pago, video, IA, correo, inscripciones) MUST estar desactivados en la nube; si falta configuración real, el servicio MUST no arrancar.
- **FR-019**: El envío de correo en la nube MUST usar Amazon SES en modo sandbox: el remitente usa el dominio `kawsayyuyay.site` verificado con registros DNS (DKIM) en Cloudflare, y los correos solo se entregan a destinatarios verificados por la estudiante; el runbook MUST explicar cómo verificar destinatarios y que el paso a producción de SES está fuera de alcance.
- **FR-019a**: La identidad de dominio `kawsayyuyay.site` en SES y sus registros DKIM (y los de SPF/DMARC del subdominio de envío, si aplican) MUST crearse en Cloudflare desde la infraestructura como código, sin tocar otros registros de la zona; la verificación MUST completarse sin pasos manuales en DNS.
- **FR-019b**: La lista de destinatarios verificados para la demo MUST ser configurable (una variable con los correos de la estudiante, el docente y cuentas de prueba); cada dirección recibe el correo de confirmación de AWS y el runbook indica que hay que abrirlo. Los correos reales no se versionan: van en un archivo de variables local ignorado por git, con un ejemplo de marcadores.
- **FR-019c**: El runbook MUST documentar paso a paso cómo solicitar el acceso de producción de SES (salir del sandbox) si el docente quiere registrarse en vivo con un correo no verificado: qué formulario usar, qué responder sobre el caso de uso, cuánto suele tardar y el plan alternativo si no se aprueba a tiempo (verificar el correo del docente antes de la sustentación).

**Base de datos**

- **FR-020**: Las migraciones y semillas MUST ejecutarse en la nube mediante una tarea controlada, una sola vez por versión y antes de que la nueva versión atienda; las semillas MUST ser idempotentes.
- **FR-021**: La ingesta de transcripciones del asistente MUST poder ejecutarse en la nube para los cursos semilla.

**Borde (Cloudflare)**

- **FR-022**: `elearning.kawsayyuyay.site` MUST resolverse con proxy de Cloudflare hacia el origen en AWS; HTTP MUST redirigirse a HTTPS.
- **FR-023**: El origen MUST presentar un certificado válido para el nombre público. SSL Full (strict) MUST aplicarse solo a `elearning.kawsayyuyay.site` mediante una Configuration Rule creada a mano; el modo SSL de la zona y la configuración de otros hostnames MUST NOT modificarse. `quickstart.md` y el runbook MUST incluir los pasos exactos y el orden (la regla antes de crear el registro DNS, para evitar un bucle de redirecciones si la zona estuviera en *Flexible*).
- **FR-024**: Los contenidos estáticos y el catálogo público MUST cachearse en el borde según la política de 3.10 de la propuesta.
- **FR-025**: La ruta `/api/purchase/webhooks/payment` MUST tener un límite de peticiones por IP en el gateway (nginx, siempre) y SHOULD tenerlo además en el borde de Cloudflare cuando la regla gratuita de límite esté disponible en la zona; si no lo está (p. ej. la usa kawsay), se documenta en el runbook y el límite del gateway cumple el requisito.

**Webhook de Culqi**

- **FR-026**: El servicio de compras MUST aceptar las variables opcionales `CULQI_WEBHOOK_USER` y `CULQI_WEBHOOK_PASSWORD`: vacías ⇒ no exige autenticación; con valor ⇒ `POST /webhooks/payment` MUST exigir HTTP Basic.
- **FR-027**: La comparación de credenciales MUST hacerse en tiempo constante.
- **FR-028**: Un aviso sin credenciales, con credenciales incorrectas o con otro esquema MUST recibir 401 antes de leer el cuerpo y sin consultar a Culqi.
- **FR-029**: La cabecera `Authorization`, el usuario y la contraseña MUST NOT aparecer en registros, errores ni trazas.
- **FR-030**: La re-consulta a Culqi MUST seguir siendo la única que decide el estado del pago.
- **FR-031**: El contrato `openapi.yaml`, el README del servicio y `.env.example` (solo marcadores) MUST documentar el mecanismo y que Integración y Producción usan credenciales distintas.

**CI/CD**

- **FR-032**: Un flujo de GitHub Actions lanzado a mano MUST construir, publicar (con la etiqueta del commit) y desplegar las imágenes, autenticándose con credenciales temporales (OIDC) limitadas a este proyecto; MUST NOT existir access keys de AWS en GitHub.
- **FR-033**: El despliegue MUST revertir automáticamente a la versión anterior si la nueva no pasa la verificación de salud.
- **FR-032a**: Un flujo de operación de GitHub Actions lanzado a mano MUST ofrecer las acciones `estado`, `encender`, `apagar`, `nivel` (normal/carga) y `capacidad` (spot/on-demand), con el mismo comportamiento que el CLI. Las acciones que cambian el costo MUST esperar la aprobación de la estudiante en un environment protegido. El token DNS de Cloudflare MUST guardarlo la estudiante como secreto de ese environment, y el rol de AWS de ese flujo MUST poder usarse solo desde ese environment. `destruir` MUST NOT estar disponible en GitHub.
- **FR-034**: Ningún flujo MUST dispararse automáticamente (push, horario) para crear, cambiar o destruir infraestructura con costo; solo los lanzamientos manuales aprobados de FR-032a.

**Verificación y documentación**

- **FR-035**: Una prueba de humo MUST verificar tras cada despliegue: HTTPS y certificado, salud de los 7 servicios, registro e inicio de sesión, catálogo, compra en sandbox de Culqi y una pregunta al asistente; su resultado MUST guardarse en `.local-evidencias/`.
- **FR-036**: MUST existir un runbook en español con: requisitos previos, estimación de costo, creación, pasos manuales (Configuration Rule de SSL para `elearning`, reglas de límite y caché, webhook de Culqi), verificación, despliegue de versiones, destrucción, renovación de llaves y problemas comunes.
- **FR-037**: MUST registrarse un ADR con las decisiones de despliegue y las desviaciones frente a la propuesta y su costo.

### Key Entities

- **Entorno demo**: conjunto de recursos de la nube identificados por los tags del proyecto; tiene estado (apagado, creándose, en marcha, destruyéndose) y una estimación de costo.
- **Versión desplegada**: conjunto de imágenes con la misma etiqueta de commit; se activa solo si pasa la salud.
- **Secreto**: valor sensible con nombre, guardado solo en el gestor de secretos y referenciado por los servicios.
- **Credenciales del webhook**: par opcional usuario/contraseña compartido con el panel de Culqi.
- **Evidencia de despliegue**: resultado de la prueba de humo, capturas y costo observado, guardados localmente.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: El entorno completo pasa de apagado a en línea (prueba de humo en verde) en menos de 45 minutos y con un solo comando de creación más los pasos manuales documentados.
- **SC-001a**: Tras el comando de encender, el entorno pasa la prueba de humo en el tiempo documentado (objetivo: menos de 20 minutos) y con el 100 % de los datos previos.
- **SC-001b**: Apagado, el costo diario es al menos un 80 % menor que encendido en nivel normal.
- **SC-001c**: Con capacidad Spot, el costo diario encendido en nivel normal es al menos un 30 % menor que con on-demand.
- **SC-002**: La destrucción deja 0 recursos con costo recurrente con el tag del proyecto y 0 cambios en recursos de otros proyectos.
- **SC-003**: El costo real observado en un día encendido no supera la estimación aprobada en más de un 20 %.
- **SC-004**: El 100 % de los recursos creados tiene los dos tags obligatorios.
- **SC-005**: La prueba de humo pasa los 6 flujos (HTTPS, salud, cuenta, catálogo, compra, asistente) en el 100 % de los despliegues aceptados.
- **SC-006**: Un usuario abre la página de inicio por HTTPS en menos de 3 segundos desde Perú en una conexión normal.
- **SC-007**: Al reemplazar una réplica, 0 usuarios pierden la sesión y la réplica nueva atiende en menos de 2 minutos.
- **SC-008**: 0 secretos en el repositorio, en las imágenes o en los registros (verificado con un escaneo de secretos y búsqueda en registros).
- **SC-009**: El 100 % de los avisos falsos al webhook con credenciales configuradas se rechazan sin consultar a Culqi.
- **SC-010**: La estudiante, en una terminal nueva y sin ayuda de la sesión del asistente, completa estado → encender → prueba de humo en verde → apagar siguiendo solo el runbook; las dudas encontradas quedan corregidas en el runbook.

## Assumptions

- La cuenta AWS tiene créditos y AWS Budgets con alertas; la estudiante vigila el presupuesto.
- La región es us-east-1; la latencia desde Perú es aceptable para la demo.
- La zona `kawsayyuyay.site` está en el plan gratuito de Cloudflare; el token DNS existente (DNS Edit + Zone Read) basta para registros; las reglas de límite de peticiones disponibles en el plan gratuito bastan para el webhook. Si alguna regla necesita más permisos, la estudiante la crea a mano guiada por el runbook.
- Culqi sigue en modo integración (sandbox); el paso a producción está fuera de alcance.
- Groq (plan gratuito) sigue siendo el LLM; los videos y subtítulos siguen en Cloudflare Stream.
- El repositorio en GitHub es el origen de CI/CD; la estudiante puede crear el proveedor OIDC y el rol en AWS mediante la infraestructura como código.
- Fuera de alcance: Prometheus/Grafana, alertas de servicio y k6 en la nube (spec 014); dominio propio de correo; alta disponibilidad multirregión; paso a producción de Culqi.

## Clarifications

### Session 2026-12-09

- Q: ¿Qué nivel de capacidad tiene el entorno demo? → A: Mínimo para el día a día, con una variable para subir a 2 réplicas y réplica de lectura solo durante las pruebas de carga (spec 014).
- Q: ¿Cómo se envían los correos en la nube? → A: Amazon SES en modo sandbox, con el dominio verificado en Cloudflare y destinatarios verificados.
- Q: ¿El entorno queda encendido 24 h? → A: No. Hay comandos de apagar y encender; la estimación muestra costo encendido (normal y carga), apagado, tiempo de arranque y un ejemplo de 8 días encendidos.
- Q: ¿Qué cubre SES? → A: Dominio verificado con DKIM en Cloudflare desde la infraestructura como código, lista configurable de destinatarios de la demo y pasos documentados para pedir el acceso de producción.
- Q: ¿Se cambia el modo SSL de la zona? → A: No. Una Configuration Rule aplica SSL Full (strict) solo al hostname `elearning.kawsayyuyay.site`; la crea la estudiante a mano; kawsay queda intacto.
- Q: ¿Quién verifica el runbook (SC-010)? → A: La estudiante, en una terminal nueva y sin ayuda de la sesión del asistente.
- Q: ¿El límite del webhook debe estar sí o sí en el borde? → A: Siempre en nginx; en Cloudflare cuando la regla gratuita esté disponible (FR-025).
- Q: ¿Cómo bajar el costo? → A: Fargate Spot en los días de trabajo y on-demand para la sustentación (DA-009, FR-007a).
- Q: ¿Se puede operar desde GitHub? → A: Sí: flujo manual con estado, encender, apagar, nivel y capacidad, con aprobación en un environment protegido; destruir solo en la terminal (DA-006, FR-032a).
