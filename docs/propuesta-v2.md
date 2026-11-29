# Plataforma E-learning EIS-UNSCH: propuesta de arquitectura v2 (Cap. I a III)

Nov 25, 2026 · @lucy

## Notas de la versión 2

Esta versión reorganiza la propuesta en capítulos (I Aspectos generales, II Marco teórico, III Análisis y diseño) y deja definidos los capítulos IV y V, que se escriben durante la construcción. Cubre los criterios 1 a 3 de la rúbrica completos y deja diseñados los criterios 4 a 14.

Cambios principales respecto a la versión 1:

- Requisitos con código (RF-xx, RNF-xx) y prioridad; se agregan 9 requisitos funcionales nuevos (docente, reseñas, cupones, verificación pública, auditoría, entre otros).
- Disponibilidad corregida: 99.9 % equivale a 43.8 minutos de caída al mes, no a 30 s por hora.
- Modelo de capacidad que traduce la alta concurrencia de usuarios a peticiones por segundo.
- Arquitectura C2 completa con 8 contenedores de backend (antes 4) y fichas listas para dibujar en draw.io.
- Marco teórico, modelo de datos, ADRs, estrategia de caché, base de datos, DNS/CDN, pruebas, CI/CD y k6.
- Pasarela de pago desacoplada mediante un adaptador, con Culqi en modo integración.

### Decisión sobre la pasarela de pago

Culqi no cobra afiliación ni mensualidad: cobra una comisión por cada venta exitosa, alrededor de 3.44 % + IGV con tarjeta nacional ([KOM, 2025](https://kom.pe/como-integrar-culqi-woocommerce-peru/)). Para desarrollar no se paga nada: el ambiente de integración usa llaves de prueba y tarjetas de prueba que simulan pagos sin mover dinero ([manual de Culqi](https://docs.culqi.com/pdf/manual_woocommerce.pdf)). La limitación está en producción: para cobrar de verdad se necesita RUC activo y una cuenta bancaria a nombre del titular.

Decisión para el proyecto: **Culqi en modo integración (pruebas)** detrás de una interfaz `PaymentGateway`. Si al crear la cuenta en CulqiPanel no logras obtener llaves de prueba sin RUC, la alternativa es **Mercado Pago**, que ofrece cuentas y tarjetas de prueba para desarrolladores; en el peor caso, un `SimulatedPaymentGateway` propio. Cambiar de pasarela solo cambia el adaptador, no el servicio de Compra (ADR-005).

## CAPÍTULO I. ASPECTOS GENERALES DEL PROYECTO

### 1.1 Descripción del contexto y del problema

**Contexto.** La Escuela Profesional de Ingeniería de Sistemas de la Universidad Nacional de San Cristóbal de Huamanga (UNSCH) no cuenta con una plataforma propia de cursos virtuales. Dentro de la universidad existen iniciativas afines, como INDIFOR, que ofrece formación en informática general, y programas de educación continua de otras facultades orientados a sus propias áreas. Ninguna cubre los contenidos técnicos de la especialidad: programación, redes, bases de datos, informática forense y áreas afines.

Los docentes de la Escuela producen conocimiento especializado que hoy se queda en el aula o se publica en plataformas externas sin respaldo institucional. Los estudiantes y egresados, por su parte, buscan certificaciones en esos temas fuera de la universidad.

**Problema.** Se necesita una plataforma institucional donde los docentes publiquen cursos (de pago o gratuitos por tiempo limitado), los estudiantes los compren o se inscriban, avancen a su ritmo y obtengan un certificado verificable emitido por la Escuela, con un asistente de inteligencia artificial que resuelva dudas sobre el contenido de cada clase las 24 horas.

El problema arquitectónico central es la **concurrencia**. Una plataforma universitaria no recibe tráfico uniforme: recibe picos concentrados cuando se abre la inscripción a un curso de alta demanda, cuando se libera un curso gratuito por tiempo limitado, en campañas de difusión o en vísperas de evaluaciones. Por requerimiento del curso, el sistema debe soportar **miles de usuarios concurrentes** sin degradar el servicio. Un servidor único con una base de datos única no resiste ese escenario: la solución exige escalamiento horizontal, caché en varios niveles, separación de lecturas y escrituras y distribución de contenido por CDN.

**Problemas específicos que la arquitectura debe resolver:**

1. Servir el catálogo y el video a miles de usuarios simultáneos con tiempos de respuesta bajos.
2. Registrar el progreso de miles de estudiantes que ven clases a la vez sin saturar la base de datos.
3. Procesar pagos sin cobros duplicados aunque el usuario reintente o haga doble clic.
4. Evitar que una cuenta comprada se comparta entre muchas personas.
5. Responder dudas con IA basadas en el contenido real del curso, sin que una falla del proveedor de IA afecte al resto de la plataforma.
6. Emitir certificados que cualquier tercero pueda verificar y que no puedan falsificarse.

### 1.2 Objetivos

#### 1.2.1 Objetivo general

Diseñar, implementar y desplegar una plataforma e-learning para la Escuela Profesional de Ingeniería de Sistemas de la UNSCH, con una arquitectura de microservicios escalable horizontalmente que soporte una alta concurrencia de usuarios con un tiempo de respuesta p95 menor a 300 ms en la API y una tasa de error menor al 1 %, e incorpore un asistente de aprendizaje basado en IA.

#### 1.2.2 Objetivos específicos

1. Identificar los requisitos funcionales y no funcionales de la plataforma y expresarlos como especificaciones verificables siguiendo el enfoque de Desarrollo Guiado por Especificaciones (SDD).
2. Diseñar la arquitectura de alto y bajo nivel con el modelo C4 y documentar las decisiones mediante registros de decisiones arquitectónicas (ADR).
3. Implementar los servicios de autenticación, catálogo, compra, progreso, certificación, asistente IA y notificaciones, con pruebas unitarias, de integración y End to End automatizadas.
4. Implementar una estrategia de caché en dos niveles (CDN y Redis) y de escalabilidad de base de datos (réplica de lectura, pool de conexiones, índices y particionado).
5. Integrar un asistente de IA que responda preguntas usando la transcripción de cada clase mediante recuperación aumentada (RAG), citando el minuto del video.
6. Desplegar la plataforma en la nube con dominio propio, DNS y CDN, e integración y despliegue continuos (CI/CD).
7. Validar el comportamiento del sistema ante miles de usuarios concurrentes con pruebas de carga en k6 y analizar los resultados con métricas de observabilidad.
8. Mantener un costo de operación mínimo, priorizando capas gratuitas y créditos de la nube.

### 1.3 Alcances y limitaciones

#### 1.3.1 Alcances

- Catálogo de cursos con categorías, búsqueda, filtros, precios, reseñas y valoraciones.
- Registro, verificación de correo, autenticación, recuperación de contraseña y control de sesiones simultáneas por cuenta.
- Gestión de cursos por el docente: secciones, clases, carga de video a Cloudflare Stream y materiales descargables.
- Autorización de cursos y certificados por la Dirección de Escuela.
- Compra de cursos con pasarela de pago en modo integración (Culqi), con idempotencia, y cupones de descuento para campañas.
- Inscripción a cursos gratuitos con ventana de acceso por tiempo limitado.
- Reproducción de video-clases con URL firmada y registro de progreso.
- Emisión automática de certificados en PDF con código QR y página pública de verificación.
- Asistente de IA en un panel lateral de la clase, basado en la transcripción del video (RAG).
- Notificaciones por correo: compra, cierre próximo de acceso gratuito y certificado emitido.
- Panel del docente (avance de sus estudiantes) y panel de la Dirección (métricas y autorizaciones).
- Despliegue en AWS (ECS Fargate, RDS PostgreSQL, ElastiCache Redis), dominio con DNS y CDN en Cloudflare, CI/CD con GitHub Actions, observabilidad con Prometheus y Grafana, y pruebas de carga con k6.
- Documentación con modelo C4 (contexto, contenedores, componentes), ADRs y especificaciones SDD.

#### 1.3.2 Limitaciones (fuera de alcance)

- Codificación o transcodificación propia de video: se delega a Cloudflare Stream.
- Entrenamiento o ajuste fino de un modelo de lenguaje propio: se consume un LLM existente vía API.
- Cobros reales: la pasarela opera en modo integración, porque el cobro en producción requiere RUC y cuenta bancaria del comercio.
- Facturación electrónica y gestión contable o tributaria.
- Herramientas de grabación o edición de video para docentes.
- Aplicación móvil nativa (la web es responsive).
- Sistema de recomendaciones o marketing personalizado.
- Internacionalización: la plataforma estará solo en español.
- Clases en vivo (streaming en directo).

#### 1.3.3 Supuestos

- La carga se valida con usuarios virtuales (k6), no con personas reales.
- Los videos de prueba son grabaciones propias o con permiso de sus autores.
- La infraestructura en AWS se mantiene encendida solo durante las pruebas y la sustentación, para cuidar el presupuesto.

## CAPÍTULO II. MARCO TEÓRICO

### 2.1 Plataformas e-learning

Una plataforma e-learning es un sistema web que gestiona la publicación de contenidos formativos, la inscripción de estudiantes, el seguimiento de su avance y la certificación. Se distinguen los LMS institucionales (orientados a cursos regulares con docente) de las plataformas de cursos bajo demanda, donde el estudiante avanza a su ritmo sobre video-clases. Este proyecto pertenece al segundo tipo, cuyo patrón de uso es mayoritariamente de lectura: explorar, reproducir y consultar.

### 2.2 Atributos de calidad y escenarios

La arquitectura de un sistema se evalúa por cómo satisface sus atributos de calidad: escalabilidad, disponibilidad, rendimiento, seguridad, mantenibilidad y testabilidad. Bass, Clements y Kazman proponen expresarlos como escenarios medibles con seis partes: fuente, estímulo, artefacto, entorno, respuesta y medida de la respuesta. Un escenario convierte un deseo ("debe ser rápido") en un criterio verificable ("p95 < 300 ms bajo carga máxima").

### 2.3 Escalabilidad, concurrencia y ley de Little

La escalabilidad vertical aumenta los recursos de un servidor; la horizontal agrega más instancias detrás de un balanceador de carga. La horizontal exige que los servicios sean **sin estado**: ningún dato de sesión vive en la memoria de una instancia, de modo que cualquier réplica puede atender cualquier petición.

Usuarios concurrentes no es lo mismo que peticiones por segundo. La ley de Little relaciona ambas magnitudes: el número medio de usuarios en el sistema (N) es igual al rendimiento (X, peticiones por segundo) por el tiempo que cada usuario pasa en un ciclo, que es el tiempo de respuesta (R) más el tiempo de pensar entre acciones (Z).

```latex
N = X \cdot (R + Z) \quad\Rightarrow\quad X = \frac{N}{R + Z}
```

### 2.4 Arquitectura de microservicios y arquitectura hexagonal

Los microservicios dividen un sistema en servicios pequeños, desplegables de forma independiente y organizados alrededor de capacidades de negocio, que se comunican por HTTP o mensajes. Permiten escalar solo lo que recibe más carga (por ejemplo, el catálogo) y aislar fallos, a cambio de mayor complejidad operativa.

Dentro de cada servicio se aplica la arquitectura hexagonal (puertos y adaptadores) de Cockburn: el dominio y los casos de uso no dependen de frameworks ni de bases de datos; estas se conectan mediante adaptadores. Así una pasarela de pago o un proveedor de IA se reemplazan cambiando un adaptador.

### 2.5 Comunicación asíncrona y eventos

Las tareas que no necesitan respuesta inmediata (enviar un correo, emitir un certificado) se publican como eventos en una cola o flujo de mensajes y se procesan por consumidores independientes. Esto reduce el tiempo de respuesta percibido y desacopla los servicios. Redis Streams ofrece flujos persistentes con grupos de consumidores y confirmación de mensajes.

### 2.6 Caché y redes de distribución de contenido (CDN)

Una caché guarda resultados costosos para servirlos sin recalcularlos. En el patrón **cache-aside**, la aplicación consulta primero la caché y, si el dato no está, lo lee de la base de datos y lo almacena con un tiempo de vida (TTL). Una CDN replica el contenido en servidores cercanos al usuario (borde), reduce la latencia y absorbe el tráfico antes de que llegue al origen. Un riesgo conocido es la **estampida de caché**: muchas peticiones simultáneas encuentran la clave vencida y golpean la base de datos a la vez.

### 2.7 Escalabilidad de bases de datos relacionales

Las técnicas principales son: réplicas de lectura (copias asíncronas que atienden consultas), separación de lecturas y escrituras (CQRS ligero), pools de conexiones (PgBouncer) para no agotar las conexiones del servidor, índices adecuados a las consultas frecuentes, particionado de tablas grandes por rango de fechas y escritura diferida (write-behind), que acumula escrituras frecuentes y las aplica por lotes.

### 2.8 Modelo C4 y registros de decisiones arquitectónicas

El modelo C4 de Simon Brown describe la arquitectura en cuatro niveles de zoom: Contexto (el sistema, sus usuarios y sistemas externos), Contenedores (aplicaciones y almacenes de datos desplegables), Componentes (partes internas de un contenedor) y Código. Los ADR, propuestos por Michael Nygard, registran cada decisión importante con su contexto, la decisión, las alternativas y sus consecuencias.

### 2.9 Desarrollo Guiado por Especificaciones (SDD)

El SDD invierte el orden habitual: la especificación (qué debe hacer el sistema y por qué) es el artefacto principal, y el plan técnico, las tareas y el código se derivan de ella. Con agentes de programación asistidos por IA, la especificación actúa como contrato que guía y limita la generación de código. GitHub Spec Kit implementa este flujo en fases: constitución, especificación, clarificación, plan, tareas, análisis e implementación.

### 2.10 Modelos de lenguaje y generación aumentada por recuperación (RAG)

Un modelo de lenguaje grande (LLM) genera texto a partir de una instrucción, pero puede inventar datos si no tiene la información. RAG (Lewis et al., 2020) combina el LLM con una búsqueda: el texto fuente se divide en fragmentos, cada fragmento se convierte en un vector numérico (embedding) y, ante una pregunta, se recuperan los fragmentos más similares y se entregan al modelo como contexto. pgvector agrega este tipo de búsqueda a PostgreSQL.

### 2.11 Pagos en línea e idempotencia

Una pasarela de pago procesa transacciones con tarjeta o billeteras digitales a cambio de una comisión. Una operación es idempotente si ejecutarla varias veces produce el mismo efecto que ejecutarla una vez. En pagos se logra con una clave de idempotencia única por intento: si la petición se repite con la misma clave, el servidor devuelve el resultado original sin volver a cobrar.

### 2.12 Pruebas de software y pruebas de carga

La pirámide de pruebas recomienda muchas pruebas unitarias (rápidas y aisladas), menos de integración (componentes con sus dependencias reales) y pocas End to End (flujos completos desde el navegador). Las pruebas de carga simulan usuarios concurrentes para medir latencia y errores; sus tipos son de humo, de carga, de estrés, de pico (spike) y de resistencia (soak). k6 define estos escenarios en JavaScript con umbrales de aceptación.

### 2.13 Computación en la nube, CI/CD e infraestructura como código

Los contenedores (Docker) empaquetan cada servicio con sus dependencias; un orquestador como Amazon ECS con Fargate los ejecuta sin administrar servidores y los escala automáticamente. La integración continua compila y prueba cada cambio; el despliegue continuo lo publica automáticamente si las pruebas pasan. La infraestructura como código (Terraform) describe los recursos de la nube en archivos versionados, lo que permite crearlos y destruirlos de forma reproducible.

## CAPÍTULO III. ANÁLISIS Y DISEÑO DE LA PLATAFORMA

### 3.1 Stakeholders, actores y casos de abuso

#### 3.1.1 Stakeholders

| Stakeholder | Tipo | Interés o rol |
| --- | --- | --- |
| Estudiante o egresado | Externo | Encontrar cursos, pagar o inscribirse, aprender a su ritmo y certificarse, sin interrupciones en picos de demanda |
| Docente UNSCH | Externo | Publicar cursos de la especialidad y monitorear el avance de sus estudiantes |
| Dirección de la Escuela | Interno | Autorizar cursos, validar la emisión de certificados a nombre de la Escuela y ver métricas |
| Equipo de soporte | Interno | Resolver incidencias y monitorear el sistema durante los picos |
| Equipo de desarrollo (arquitecto y desarrollador) | Interno | Diseñar, construir y operar un sistema escalable, mantenible y de bajo costo |
| Tercero verificador (empleador u otra institución) | Externo | Comprobar que un certificado es auténtico |
| Pasarela de pago (Culqi) | Proveedor | Procesar pagos sin duplicados ni fraude |
| Cloudflare (Stream, DNS y CDN) | Proveedor | Alojar y entregar video; resolver el dominio y servir contenido en el borde |
| Proveedor de LLM | Proveedor | Generar respuestas del asistente a partir de la transcripción |
| Proveedor de correo | Proveedor | Entregar las notificaciones |

#### 3.1.2 Actores del sistema

| Actor | Rol en el sistema | Permisos principales |
| --- | --- | --- |
| Visitante | Usuario sin sesión | Ver catálogo, detalle de cursos y verificar certificados |
| Estudiante | STUDENT | Comprar o inscribirse, ver clases, usar el asistente, reseñar, descargar certificados |
| Docente | TEACHER | Crear y editar sus cursos, subir videos, ver avance de sus estudiantes |
| Dirección | DIRECTOR | Autorizar cursos y certificados, crear cupones, ver métricas globales |
| Sistema (tareas programadas) | — | Cerrar ventanas gratuitas, volcar progreso, enviar recordatorios |

#### 3.1.3 Casos de abuso (actores adversarios)

La cuenta compartida no es un stakeholder sino un actor adversario. Se documentan como casos de abuso con su mitigación:

| Caso de abuso | Mitigación | Requisito |
| --- | --- | --- |
| Varias personas usan una misma cuenta comprada | Máximo 2 sesiones activas; la 3.ª cierra la más antigua; alerta si hay accesos simultáneos desde ubicaciones incompatibles | RF-03 |
| Compartir el enlace del video fuera de la plataforma | URL firmada de Cloudflare Stream que expira en 1 hora, emitida solo a inscritos | RF-14 |
| Fuerza bruta sobre el login | Límite de intentos por IP y por cuenta; bloqueo temporal | RNF-04 |
| Falsificar un certificado | Código único + hash del contenido verificable en página pública | RF-19 |
| Abusar del asistente IA (costo) | 20 mensajes por hora por estudiante; solo inscritos | RF-17 |
| Repetir una petición de pago | Clave de idempotencia | RF-09 |

### 3.2 Requisitos funcionales

Son 23 requisitos en 11 módulos; 9 son nuevos respecto a la versión 1. Cada uno se convertirá en una especificación SDD con criterios de aceptación. Prioridad Alta = imprescindible para la demo y la rúbrica.

| Código | Módulo | Requisito | Prioridad | Origen |
| --- | --- | --- | --- | --- |
| RF-01 | Autenticación | Registrar usuarios con correo y contraseña, con verificación del correo | Alta | Nuevo |
| RF-02 | Autenticación | Iniciar y cerrar sesión; recuperar la contraseña por correo | Alta | v1 ampliado |
| RF-03 | Autenticación | Limitar a 2 las sesiones activas por cuenta y alertar accesos simultáneos desde ubicaciones incompatibles | Alta | v1 |
| RF-04 | Autenticación | Gestionar roles: estudiante, docente y Dirección | Alta | Nuevo |
| RF-05 | Catálogo | Mostrar cursos publicados con categorías, búsqueda por texto y filtros por precio, modalidad y valoración | Alta | v1 |
| RF-06 | Catálogo | Mostrar el detalle del curso: temario, docente, duración, precio y valoración | Alta | v1 |
| RF-07 | Catálogo | Permitir reseñas y valoraciones solo a estudiantes inscritos | Media | Nuevo |
| RF-08 | Gestión de cursos | El docente crea y edita cursos, secciones y clases, sube videos y materiales, y envía el curso a revisión | Alta | Nuevo |
| RF-09 | Compra | Pagar con tarjeta o Yape mediante la pasarela, de forma idempotente | Alta | v1 |
| RF-10 | Compra | Otorgar acceso inmediato al confirmar el pago | Alta | v1 |
| RF-11 | Compra | Aplicar cupones de descuento creados por la Dirección para campañas | Media | Nuevo |
| RF-12 | Compra | Mostrar al estudiante su historial de compras | Baja | Nuevo |
| RF-13 | Cursos gratuitos | Inscribir sin pago durante una ventana definida por el docente y cerrar el acceso automáticamente al vencer | Alta | v1 |
| RF-14 | Reproducción | Reproducir video-clases desde Cloudflare Stream con URL firmada, solo para inscritos | Alta | v1 |
| RF-15 | Progreso | Registrar minuto de reproducción y clases completadas (≥ 90 % vista), retomar donde se quedó y calcular el avance del curso | Alta | v1 |
| RF-16 | Asistente IA | Responder en un panel lateral preguntas sobre la clase usando solo su transcripción y citando el minuto \[mm:ss\] | Alta | v1 |
| RF-17 | Asistente IA | Limitar a 20 mensajes por hora por estudiante y mostrar aviso si el servicio de IA no está disponible | Alta | v1 ampliado |
| RF-18 | Certificación | Emitir automáticamente un certificado PDF con código y QR al cumplir el avance mínimo de un curso autorizado | Alta | v1 |
| RF-19 | Certificación | Verificar públicamente un certificado por su código o QR | Alta | Nuevo |
| RF-20 | Notificaciones | Enviar correos de compra, de cierre próximo de acceso gratuito (3 días antes) y de certificado emitido | Media | v1 |
| RF-21 | Administración | Panel de la Dirección con usuarios activos, cursos más vistos, estado del sistema y autorización de cursos | Alta | v1 |
| RF-22 | Administración | Panel del docente con avance de sus estudiantes y preguntas frecuentes al asistente | Media | Nuevo |
| RF-23 | Administración | Registrar en auditoría las acciones administrativas (autorizaciones, cupones, cambios de precio) | Baja | Nuevo |

### 3.3 Requisitos no funcionales y escenarios de calidad

#### 3.3.1 Requisitos no funcionales

| Código | Atributo | Requisito medible |
| --- | --- | --- |
| RNF-01 | Escalabilidad | Soportar alta concurrencia (miles de usuarios simultáneos) escalando horizontalmente los servicios sin cambiar código |
| RNF-02 | Disponibilidad | 99.9 % mensual (máximo 43.8 min de caída al mes); mínimo 2 réplicas por servicio en 2 zonas de disponibilidad |
| RNF-03 | Rendimiento | API: p95 < 300 ms en lecturas y < 500 ms en escrituras bajo carga máxima. Web: carga del catálogo e inicio de reproducción < 2 s |
| RNF-04 | Seguridad | HTTPS en todo; contraseñas con argon2; JWT de 15 min; máximo 5 intentos de login por minuto por IP; controles contra el OWASP Top 10; secretos fuera del código |
| RNF-05 | Privacidad | Tratar datos personales conforme a la Ley N.º 29733 de Protección de Datos Personales: consentimiento explícito, datos mínimos y política de privacidad publicada |
| RNF-06 | Interoperabilidad | APIs REST documentadas con OpenAPI 3; integraciones externas detrás de adaptadores |
| RNF-07 | Mantenibilidad | Arquitectura hexagonal por servicio; agregar una modalidad de curso no modifica otros servicios |
| RNF-08 | Testabilidad | Cobertura ≥ 70 % en dominio y casos de uso; 6 flujos E2E automatizados |
| RNF-09 | Integridad y trazabilidad | Cada certificado es único por estudiante y curso, con código y hash verificables; ningún pago se registra dos veces |
| RNF-10 | Usabilidad y accesibilidad | Interfaz en español, responsive desde 360 px, conforme a WCAG 2.1 nivel AA |
| RNF-11 | Observabilidad | Métricas (latencia, errores, CPU, réplicas, aciertos de caché) en Grafana y logs estructurados en JSON con identificador de petición |
| RNF-12 | Resiliencia | Una falla del proveedor de IA o de correo no afecta compra, reproducción ni progreso (timeouts y circuit breaker) |
| RNF-13 | Costo | Operación dentro de los créditos de AWS y capas gratuitas; infraestructura que se crea y destruye con un comando |

#### 3.3.2 Escenarios de atributos de calidad

| Atributo | Fuente y estímulo | Entorno | Respuesta | Medida |
| --- | --- | --- | --- | --- |
| Escalabilidad | Miles de usuarios virtuales navegan, ven clases y compran | Producción, inicio con 2 réplicas por servicio | ECS agrega réplicas automáticamente | Error < 1 %; p95 dentro de RNF-03 |
| Rendimiento | Pico de consultas al catálogo | Apertura de inscripción | Respuesta desde CDN o Redis | p95 < 300 ms; aciertos de caché > 90 % |
| Disponibilidad | Falla una réplica del servicio de catálogo | Carga normal | El balanceador la retira y ECS la reemplaza | 0 errores visibles; reemplazo < 2 min |
| Seguridad | Una cuenta inicia sesión en un 3.er dispositivo | Normal | Se cierra la sesión más antigua y se notifica | 100 % de los casos de prueba |
| Integridad | El estudiante hace doble clic en Pagar | Pico | Se procesa un solo cargo | 1 cargo y 1 registro por clave de idempotencia |
| Resiliencia | El proveedor de LLM no responde | Normal | El panel muestra aviso; la clase sigue funcionando | Timeout en 20 s; 0 errores en otros servicios |
| Rendimiento IA | Un estudiante pregunta al asistente | Normal | Respuesta en streaming | Primer texto < 3 s |

### 3.4 Modelo de capacidad

La concurrencia se traduce a peticiones por segundo con la ley de Little (sección 2.3). La tabla expresa la carga **por cada 1 000 usuarios concurrentes**, de modo que el modelo escala de forma lineal hasta la carga objetivo que se defina en las pruebas: cada 1 000 usuarios generan unas 74 peticiones por segundo, y alrededor del doble en un pico. Los porcentajes y tiempos son supuestos de diseño que se validarán con k6.

| Tipo de usuario | % | Usuarios por cada 1 000 | Petición cada | Peticiones/s por cada 1 000 | Componente que la atiende |
| --- | --- | --- | --- | --- | --- |
| Viendo una clase (latido de progreso) | 60 | 600 | 15 s | 40 (escritura) | Progreso → Redis; volcado por lotes a PostgreSQL |
| Navegando catálogo y detalle | 30 | 300 | 10 s | 30 (lectura) | CDN y Redis; la base de datos casi no se toca |
| Login, perfil y compra | 8 | 80 | 20 s | 4 | Autenticación y Compra |
| Chat con el asistente IA | 2 | 20 | 60 s | 0.3 | Asistente IA (con límite por usuario) |
| **Total** | 100 | 1 000 | — | **≈ 74** (pico ≈ 150) | — |

Tres conclusiones guían el diseño: el video no suma carga porque lo entrega Cloudflare Stream directamente al navegador; las lecturas del catálogo (unos 40 % de las peticiones) deben resolverse en caché; y las escrituras de progreso (más de la mitad de las peticiones) deben agruparse antes de llegar a la base de datos.

### 3.5 Proceso de extremo a extremo y casos de uso

#### 3.5.1 Proceso del estudiante

Explorar catálogo → iniciar sesión o registrarse → elegir curso → comprar o inscribirse gratis → acceder al contenido → reproducir clases (con registro automático de progreso y uso opcional del asistente IA) → completar el avance mínimo → recibir certificado → notificación por correo. La mayoría de pasos son de lectura; las escrituras se concentran en la compra y el progreso, lo que justifica las decisiones de caché y de escritura diferida.

#### 3.5.2 Casos de uso principales

| CU | Actor | Caso de uso | Requisitos |
| --- | --- | --- | --- |
| CU-01 | Visitante | Explorar y buscar cursos | RF-05, RF-06 |
| CU-02 | Visitante | Registrarse e iniciar sesión | RF-01, RF-02, RF-03 |
| CU-03 | Estudiante | Comprar un curso | RF-09, RF-10, RF-11 |
| CU-04 | Estudiante | Inscribirse a un curso gratuito | RF-13 |
| CU-05 | Estudiante | Ver una clase y retomar el avance | RF-14, RF-15 |
| CU-06 | Estudiante | Consultar al asistente IA | RF-16, RF-17 |
| CU-07 | Estudiante | Obtener y descargar el certificado | RF-18 |
| CU-08 | Tercero | Verificar un certificado | RF-19 |
| CU-09 | Docente | Publicar un curso | RF-08 |
| CU-10 | Dirección | Autorizar un curso y ver métricas | RF-21, RF-23 |

#### 3.5.3 Especificación del caso de uso CU-03: Comprar un curso

**Precondición:** el estudiante inició sesión y no tiene el curso.

1. El estudiante pulsa "Comprar" en el detalle del curso y, opcionalmente, ingresa un cupón.
2. El frontend genera una clave de idempotencia y abre el checkout de la pasarela.
3. El estudiante ingresa los datos de pago; la pasarela devuelve un token.
4. El frontend envía `POST /purchases` con el token y la cabecera `Idempotency-Key`.
5. El servicio de Compra verifica la clave en Redis; si es nueva, crea el cargo en la pasarela.
6. Al confirmarse el cargo, registra el pago y la inscripción en una transacción y publica el evento `enrollment.created`.
7. El estudiante ve el curso desbloqueado; el servicio de Notificaciones envía el correo.

**Flujos alternos:** (a) misma clave repetida: se devuelve el resultado original sin cobrar; (b) pago rechazado: se muestra el motivo y no se crea inscripción; (c) la pasarela no responde: el pago queda pendiente y se confirma por webhook.

### 3.6 Arquitectura de alto nivel

Los diagramas se dibujan en draw.io con la librería C4 (Person, Software System, External System, Container, Container Database, System Boundary y Relationship). Cada ficha indica qué forma usar, qué texto poner y qué relaciones trazar, para actualizar los diagramas de la versión 1.

#### 3.6.1 Diagrama de Contexto (C1)

**Cambios frente a la v1:** "Proveedor de CDN" pasa a llamarse Cloudflare Stream; se agregan Servicio de correo y Tercero verificador.

| Elemento | Forma C4 | Texto (nombre · descripción) |
| --- | --- | --- |
| Estudiante | Person | Estudiante · Compra o se inscribe a cursos, ve clases, consulta al asistente IA |
| Docente | Person | Docente UNSCH · Publica cursos y revisa el avance de sus estudiantes |
| Dirección de Escuela | Person | Dirección · Autoriza cursos y certificados, revisa métricas |
| Tercero verificador | Person (gris, externo) | Verificador · Comprueba la autenticidad de un certificado |
| Plataforma E-learning EIS-UNSCH | Software System (azul) | Cursos técnicos con pago, progreso, certificación y asistente IA |
| Culqi | External System | Pasarela de pagos (modo integración) |
| Cloudflare Stream | External System | Almacena, codifica y entrega video; genera subtítulos |
| Proveedor de LLM | External System | Genera respuestas del asistente |
| Servicio de correo | External System | Envía notificaciones (Amazon SES o Resend) |

| Origen | Destino | Etiqueta de la relación |
| --- | --- | --- |
| Estudiante | Plataforma | Explora, compra, ve clases y pregunta al asistente \[HTTPS\] |
| Docente | Plataforma | Publica cursos y revisa avance \[HTTPS\] |
| Dirección | Plataforma | Autoriza cursos y consulta métricas \[HTTPS\] |
| Verificador | Plataforma | Verifica certificado por código o QR \[HTTPS\] |
| Plataforma | Culqi | Crea cargos y recibe webhooks \[REST\] |
| Plataforma | Cloudflare Stream | Sube videos, firma URLs, pide subtítulos \[REST\] |
| Estudiante | Cloudflare Stream | Reproduce video \[HLS\] |
| Plataforma | Proveedor de LLM | Envía pregunta y contexto \[REST, streaming\] |
| Plataforma | Servicio de correo | Envía correos \[API/SMTP\] |

#### 3.6.2 Diagrama de Contenedores (C2)

**Cambios frente a la v1:** los contenedores de backend pasan de 4 a 8 (se agregan Certificados, Asistente IA, Notificaciones y el Worker de progreso), Redis aparece como Container Database con sus tres usos, y PostgreSQL muestra primario y réplica. Cloudflare DNS/CDN se dibuja fuera del límite del sistema, delante de la web y el gateway.

Dentro de un **System Boundary** "Plataforma E-learning EIS-UNSCH":

| Contenedor | Forma C4 | Tecnología | Responsabilidad |
| --- | --- | --- | --- |
| Aplicación web | Container (web) | Next.js, TypeScript | Interfaz para estudiante, docente y Dirección; chat lateral |
| API Gateway | Container | NGINX en ECS detrás de ALB | Enruta /api/{servicio}, limita peticiones por IP |
| Servicio de Autenticación | Container | Node.js, Express, Prisma | Registro, login, JWT, sesiones y roles |
| Servicio de Catálogo | Container | Node.js, Express, Prisma | Cursos, categorías, reseñas; caché |
| Servicio de Compra | Container | Node.js, Express, Prisma | Pagos idempotentes, inscripciones, cupones |
| Servicio de Progreso | Container | Node.js, Express | Latidos de progreso hacia Redis; URL firmada de video |
| Worker de progreso | Container | Node.js | Vuelca el progreso de Redis a PostgreSQL cada 30 s |
| Servicio de Certificados | Container | Node.js, pdf-lib | Emisión y verificación de certificados |
| Servicio Asistente IA | Container | Node.js, pgvector | Ingesta de transcripciones y chat RAG con streaming |
| Worker de Notificaciones | Container | Node.js | Consume eventos y envía correos |
| Redis | Container Database | ElastiCache Redis 7 | Caché, sesiones, idempotencia, límites, Streams |
| PostgreSQL | Container Database | RDS PostgreSQL 16 + réplica + PgBouncer | Datos transaccionales (un esquema por servicio) y vectores |

| Origen | Destino | Etiqueta |
| --- | --- | --- |
| Usuarios | Cloudflare DNS/CDN | Usa \[HTTPS\] |
| Cloudflare | Aplicación web / API Gateway | Reenvía lo que no está en caché \[HTTPS\] |
| Aplicación web | API Gateway | Llama a la API \[JSON/HTTPS\] |
| API Gateway | Cada servicio | Enruta \[HTTP\] |
| Servicios | Redis | Lee/escribe caché, sesiones y eventos \[RESP\] |
| Servicios | PostgreSQL | Escribe en primario, lee de réplica \[SQL vía PgBouncer\] |
| Compra / Progreso | Redis Streams | Publica enrollment.created, course.completed |
| Certificados / Notificaciones | Redis Streams | Consume eventos |
| Compra | Culqi | Crea cargos \[REST\] |
| Progreso, Asistente IA | Cloudflare Stream | Firma URLs; obtiene subtítulos \[REST\] |
| Asistente IA | Proveedor de LLM | Genera respuesta \[REST, streaming\] |
| Notificaciones | Servicio de correo | Envía correos \[API\] |

Consejo de dibujo: usa un color para servicios síncronos y otro para los workers, y traza las relaciones con Redis Streams con línea punteada para distinguir la comunicación asíncrona.

### 3.7 Arquitectura de bajo nivel

Se detallan los dos servicios con más lógica (Compra y Asistente IA) y el despliegue físico. Todos los servicios siguen la misma estructura hexagonal: `http` (controladores), `application` (casos de uso), `domain` (entidades y reglas) e `infrastructure` (adaptadores).

#### 3.7.1 Componentes del Servicio de Compra (C3)

| Componente | Capa | Responsabilidad |
| --- | --- | --- |
| PurchaseController | http | Expone `POST /purchases`, `POST /enrollments/free`, `POST /webhooks/payment`; valida con Zod |
| AuthMiddleware | http | Valida el JWT con la clave pública (JWKS) del servicio de Autenticación |
| PurchaseCourseUseCase | application | Orquesta el flujo de compra del CU-03 |
| EnrollFreeCourseUseCase | application | Inscribe en cursos gratuitos y valida la ventana de acceso |
| IdempotencyGuard | application | Reserva la clave en Redis (SET NX, 24 h) y devuelve el resultado guardado si se repite |
| CouponPolicy | domain | Calcula el precio final con cupón y valida vigencia y usos |
| PaymentGateway (puerto) | domain | Interfaz de cobro; implementaciones CulqiAdapter, MercadoPagoAdapter y FakePaymentGateway |
| PurchaseRepository | infrastructure | Persiste pagos e inscripciones con Prisma (esquema purchase) |
| EventPublisher | infrastructure | Publica `enrollment.created` en Redis Streams |

#### 3.7.2 Componentes del Servicio Asistente IA (C3)

| Componente | Capa | Responsabilidad |
| --- | --- | --- |
| ChatController | http | `POST /ai/lessons/:id/chat`, responde por Server-Sent Events |
| IngestionController | http | Recibe el webhook de Cloudflare Stream cuando un video está listo |
| AskQuestionUseCase | application | Verifica inscripción y límite, consulta caché, recupera fragmentos y llama al LLM |
| IngestTranscriptUseCase | application | Pide subtítulos, descarga el VTT, fragmenta y guarda embeddings |
| TranscriptChunker | domain | Divide el VTT en fragmentos de \~60 s conservando minuto de inicio y fin |
| PromptBuilder | domain | Arma la instrucción: responder solo con los fragmentos, en español, citando \[mm:ss\] |
| LlmProvider (puerto) | domain | Interfaz del modelo; adaptador real y FakeLlmProvider para pruebas |
| EmbeddingProvider (puerto) | domain | Interfaz de embeddings; adaptador local multilingüe |
| ChunkRepository | infrastructure | Búsqueda vectorial top-5 en pgvector filtrada por clase |
| RateLimiter y AnswerCache | infrastructure | Contador por usuario y caché de respuestas en Redis |
| CircuitBreaker | infrastructure | Corta llamadas al LLM tras fallos repetidos y devuelve mensaje de respaldo |

#### 3.7.3 Secuencia de la compra

Puedes pegar este bloque en draw.io (Organizar → Insertar → Avanzado → Mermaid) para obtener el diagrama de secuencia editable.

```text
sequenceDiagram
  actor E as Estudiante
  participant W as Web (Next.js)
  participant G as Pasarela (Culqi)
  participant C as Servicio Compra
  participant R as Redis
  participant DB as PostgreSQL
  E->>W: Pulsa Comprar
  W->>G: Abre checkout y obtiene token
  W->>C: POST /purchases (token, Idempotency-Key)
  C->>R: SET NX clave de idempotencia
  alt clave nueva
    C->>G: Crear cargo
    G-->>C: Cargo aprobado
    C->>DB: Guardar pago e inscripción (transacción)
    C->>R: XADD enrollment.created
    C-->>W: 201 Curso desbloqueado
  else clave repetida
    C-->>W: 200 Resultado original (sin cobrar)
  end
```

#### 3.7.4 Diagrama de despliegue

| Nodo | Contenido | Configuración |
| --- | --- | --- |
| Cloudflare (borde) | DNS del dominio, CDN, WAF | Registros `app` y `api` con proxy; SSL Full (strict) |
| AWS, región us-east-1, VPC con 2 zonas | Application Load Balancer | Certificado ACM; reglas de salud por servicio |
| ECS Fargate (subredes públicas, solo acepta tráfico del ALB) | Web, gateway, 8 contenedores de backend | 2 tareas mínimas por servicio; autoescalado por CPU 60 % y por peticiones |
| RDS PostgreSQL 16 | Primario + réplica de lectura en otra zona | PgBouncer como tarea ECS delante; backups 7 días |
| ElastiCache Redis 7 | Caché, sesiones, Streams | Nodo con réplica |
| Amazon ECR | Imágenes Docker | Una por servicio, etiquetadas con el commit |
| Monitoreo | Prometheus y Grafana | Métricas de servicios, k6 y CloudWatch |
| Generador de carga | EC2 temporal con k6 | Solo durante las pruebas |

### 3.8 Modelo de datos

Una instancia de PostgreSQL con un esquema por servicio; cada servicio solo lee y escribe en el suyo. Las referencias entre esquemas (por ejemplo `user_id` en `purchase`) se guardan como identificadores sin llave foránea, para que los servicios sigan siendo independientes.

| Esquema | Tabla | Campos principales | Restricciones e índices |
| --- | --- | --- | --- |
| auth | users | id, email, password\_hash, full\_name, role, email\_verified\_at | email único |
| auth | sessions | id, user\_id, device, ip, created\_at, last\_seen\_at, revoked\_at | índice (user\_id, revoked\_at) |
| catalog | categories | id, name, slug | slug único |
| catalog | courses | id, teacher\_id, category\_id, title, slug, price\_cents, modality (PAID, FREE\_LIMITED), free\_until, min\_progress\_pct, status (DRAFT, PENDING, APPROVED, REJECTED), version | slug único; índice (status, category\_id) |
| catalog | sections, lessons | lessons: id, section\_id, title, stream\_video\_uid, duration\_s, position | índice (section\_id, position) |
| catalog | reviews | id, course\_id, user\_id, rating 1–5, comment | único (course\_id, user\_id) |
| purchase | coupons | id, code, discount\_pct, valid\_until, max\_uses, used\_count | code único |
| purchase | payments | id, user\_id, course\_id, amount\_cents, coupon\_id, gateway, gateway\_charge\_id, status, idempotency\_key | idempotency\_key único |
| purchase | enrollments | id, user\_id, course\_id, type (PAID, FREE), expires\_at | único (user\_id, course\_id) |
| progress | lesson\_progress | user\_id, lesson\_id, position\_s, completed, updated\_at | llave primaria (user\_id, lesson\_id) |
| progress | progress\_events | id, user\_id, lesson\_id, position\_s, created\_at | particionada por mes en created\_at |
| certificate | certificates | id, code, user\_id, course\_id, issued\_at, content\_hash, pdf\_url | code único; único (user\_id, course\_id) |
| ai | transcript\_chunks | id, lesson\_id, start\_s, end\_s, text, embedding vector(384) | índice HNSW en embedding; índice lesson\_id |
| ai | chat\_messages | id, user\_id, lesson\_id, question, answer, chunk\_ids, created\_at | índice (lesson\_id, created\_at) |
| audit | audit\_logs | id, actor\_id, action, entity, entity\_id, data, created\_at | índice (entity, entity\_id) |

Para el diagrama entidad-relación, pega en draw.io (Insertar → Avanzado → Mermaid) este núcleo y completa el resto de tablas igual:

```text
erDiagram
  USERS ||--o{ SESSIONS : tiene
  COURSES ||--o{ SECTIONS : contiene
  SECTIONS ||--o{ LESSONS : contiene
  COURSES ||--o{ REVIEWS : recibe
  USERS ||--o{ ENROLLMENTS : se_inscribe
  COURSES ||--o{ ENROLLMENTS : tiene
  ENROLLMENTS ||--o| PAYMENTS : pagada_con
  COUPONS |o--o{ PAYMENTS : aplica
  USERS ||--o{ LESSON_PROGRESS : avanza
  LESSONS ||--o{ LESSON_PROGRESS : registra
  LESSONS ||--o{ TRANSCRIPT_CHUNKS : fragmentada_en
  USERS ||--o{ CERTIFICATES : obtiene
  COURSES ||--o{ CERTIFICATES : certifica
```

### 3.9 Justificación de tecnologías y decisiones arquitectónicas

#### 3.9.1 Comparación de tecnologías

| Capa | Elegida | Alternativas consideradas | Justificación |
| --- | --- | --- | --- |
| Frontend | Next.js + Tailwind | React SPA, Angular | ISR y archivos estáticos cacheables en CDN; un solo lenguaje con el backend |
| Backend | Node.js 22 + Express + TypeScript | NestJS, Spring Boot | E/S no bloqueante adecuada para muchas peticiones cortas; curva baja; tipos compartidos |
| ORM | Prisma | TypeORM, SQL directo | Migraciones versionadas, tipos generados, extensión de réplicas de lectura |
| Base de datos | PostgreSQL 16 + pgvector | MySQL, MongoDB | Transacciones para pagos, particionado nativo y búsqueda vectorial en la misma base |
| Caché y eventos | Redis 7 | Memcached, RabbitMQ, SQS | Un solo componente para caché, sesiones, contadores y Streams |
| Video | Cloudflare Stream | Amazon S3 + MediaConvert, YouTube no listado | Codificación, entrega adaptativa, URLs firmadas y subtítulos con IA incluidos |
| DNS y CDN | Cloudflare | CloudFront + Route 53 | Plan gratuito con DNS, CDN, WAF y SSL |
| Cómputo | AWS ECS Fargate | EKS, EC2 con Docker | Contenedores con autoescalado sin administrar servidores ni clúster |
| Pagos | Culqi (integración) | Mercado Pago, Izipay | Pasarela peruana sin costo fijo; ambiente de pruebas gratuito |
| Pruebas | Vitest, Supertest, Testcontainers, Playwright | Jest, Cypress | Rápidas, compatibles con TypeScript; E2E multinavegador |
| Carga | k6 | JMeter, Locust | Scripts en JavaScript, umbrales como código, salida a Prometheus |
| CI/CD e IaC | GitHub Actions + Terraform | GitLab CI, CloudFormation | Integrado al repositorio; Terraform reproducible y destruible |

#### 3.9.2 Registros de decisiones arquitectónicas (ADR)

Cada ADR se guarda como archivo en `docs/adr/` con Contexto, Decisión, Alternativas y Consecuencias.

| ADR | Decisión | Atributo que favorece | Consecuencia aceptada |
| --- | --- | --- | --- |
| 001 | Microservicios por capacidad de negocio en un monorepo | Escalabilidad, aislamiento de fallos | Más complejidad operativa que un monolito |
| 002 | Arquitectura hexagonal con adaptadores para todo servicio externo | Mantenibilidad, testabilidad | Más archivos e interfaces |
| 003 | Caché en dos niveles: CDN en el borde y Redis cache-aside, con jitter y single-flight | Rendimiento | Datos del catálogo hasta 5 min desactualizados (mitigado con invalidación) |
| 004 | Réplica de lectura, PgBouncer y un esquema por servicio en una sola instancia | Escalabilidad de BD, costo | Las lecturas pueden ver datos con segundos de retraso |
| 005 | Pasarela de pago detrás del puerto PaymentGateway, Culqi en integración, idempotencia en Redis y en BD | Integridad, portabilidad | Sin cobros reales en la demo |
| 006 | Progreso con escritura diferida (Redis y volcado cada 30 s) | Rendimiento de escritura | Si Redis falla se pueden perder hasta 30 s de progreso |
| 007 | JWT de 15 min firmado RS256 + refresh en cookie httpOnly; sesiones activas en Redis | Escalabilidad, seguridad | Revocación inmediata solo al renovar el token |
| 008 | Eventos asíncronos con Redis Streams | Desacoplamiento, costo | Menos garantías que un broker dedicado |
| 009 | RAG con pgvector y embeddings locales | Costo, simplicidad | Calidad de búsqueda menor que modelos de pago |
| 010 | Cloudflare para DNS, CDN, WAF y video | Rendimiento, costo | Dependencia de un proveedor |
| 011 | ECS Fargate con autoescalado, infraestructura en Terraform | Escalabilidad, reproducibilidad | Costo por hora mientras está encendido |
| 012 | Desarrollo guiado por especificaciones con GitHub Spec Kit | Trazabilidad requisito–código | Tiempo extra en especificar antes de codificar |

### 3.10 Estrategia de escalamiento

#### 3.10.1 Frontend y backend

- **Frontend:** páginas de catálogo y detalle generadas con ISR (revalidación cada 60 s) y servidas desde la CDN; los archivos JS y CSS llevan hash en el nombre y se cachean un año.
- **Backend:** todos los servicios son sin estado; la sesión vive en Redis y el JWT se valida localmente con la clave pública. ECS mantiene 2 tareas mínimas por servicio y escala por CPU al 60 % y por peticiones por destino del balanceador, con límite máximo por servicio para controlar el costo.
- **Aislamiento:** el gateway limita peticiones por IP; el asistente IA tiene su propio límite y circuit breaker, de modo que su saturación no afecta a los demás servicios.

#### 3.10.2 Caché

| Recurso | Nivel | TTL | Invalidación |
| --- | --- | --- | --- |
| Listado del catálogo | Cloudflare + Redis | 60 s en borde, 5 min en Redis | Al publicar o editar: borrar clave y purgar URL en Cloudflare |
| Detalle de curso | Redis | 10 min | Clave versionada `course:{slug}:v{n}` |
| Archivos estáticos | Cloudflare | 1 año | Nombre nuevo en cada build |
| Sesiones activas | Redis | 7 días | Cierre de sesión o 3.er dispositivo |
| Claves de idempotencia | Redis | 24 h | Expiran solas |
| Límites de uso (API, login, chat) | Redis | 1 min a 1 h | Ventana deslizante |
| Búfer de progreso | Redis | Hasta el volcado (30 s) | El worker lo vacía |
| Respuestas del asistente | Redis | 24 h | Al reprocesar la transcripción |

Contra la estampida: TTL con jitter (5 min ± 30 s) y single-flight (solo una petición recalcula la clave vencida con un candado `SET NX`; las demás esperan el resultado).

#### 3.10.3 Base de datos

- Lecturas a la réplica y escrituras al primario mediante la extensión de réplicas de Prisma.
- PgBouncer en modo transacción: 8 servicios × 4 réplicas × 10 conexiones = 320 conexiones de aplicación, que se reducen a unas 40 conexiones reales.
- Índices de la sección 3.8 diseñados para las consultas frecuentes.
- Particionado mensual de `progress_events` y UPSERT por lotes en `lesson_progress`.
- Backups automáticos de 7 días y migraciones versionadas en el repositorio.

#### 3.10.4 Dominio, DNS y CDN

| Registro | Tipo | Destino | Proxy de Cloudflare |
| --- | --- | --- | --- |
| app.tudominio | CNAME | Balanceador (aplicación web) | Sí |
| api.tudominio | CNAME | Balanceador (API Gateway) | Sí |
| grafana.tudominio | CNAME | Grafana | Sí, protegido con Cloudflare Access |
| Validación del certificado | CNAME | Registro indicado por AWS Certificate Manager | No |

SSL en modo Full (strict). Regla de caché que respeta `Cache-Control` en `GET /api/courses*` y omite la caché en autenticación, compra, progreso y asistente. El dominio puede ser uno de bajo costo o un subdominio proporcionado por la universidad.

### 3.11 Estrategia de calidad: pruebas, CI/CD y pruebas de carga

#### 3.11.1 Pruebas automatizadas

| Nivel | Herramienta | Alcance | Meta |
| --- | --- | --- | --- |
| Unitarias | Vitest | Reglas de dominio: idempotencia, cupones, ventana gratuita, límite de sesiones, elegibilidad de certificado, fragmentación del VTT | Cobertura ≥ 70 % en dominio y casos de uso |
| Integración | Vitest + Supertest + Testcontainers | Endpoints contra PostgreSQL y Redis reales en contenedores; pasarela y LLM simulados | Un caso exitoso y uno de error por endpoint |
| End to End | Playwright | 6 flujos: registro y login; compra con tarjeta de prueba; curso gratuito y retomar clase; asistente con cita; certificado y verificación; límite de sesiones | 6 flujos en verde en CI |

#### 3.11.2 Integración y despliegue continuos

- **Pull request:** lint, verificación de tipos, pruebas unitarias y de integración, build (solo paquetes modificados).
- **Fusión a main:** build de imágenes, publicación en ECR con autenticación OIDC, migraciones, despliegue en ECS con rollback automático, prueba de humo k6 y E2E contra staging.
- **Gobierno:** rama main protegida, revisión obligatoria de PR y checks en verde.

#### 3.11.3 Pruebas de carga

Los scripts de k6 reproducen la mezcla del modelo de capacidad (60/30/8/2) con tiempos de espera aleatorios.

| Escenario | Usuarios virtuales | Duración | Objetivo |
| --- | --- | --- | --- |
| Humo | 10 | 1 min | Validar scripts y entorno (en CI) |
| Carga | Rampa a carga media | 15 min | Comportamiento en un día normal |
| Pico | Rampa hasta la carga objetivo y sostener 10 min | 25 min | Requisito RNF-01 |
| Spike | De 0 a la carga objetivo en 1 min | 10 min | Apertura de inscripción; reacción del autoescalado |

**Criterios de aceptación:** tasa de error < 1 %, p95 < 300 ms en lecturas y < 500 ms en escrituras. Los resultados se analizan junto a las métricas de Grafana (réplicas de ECS, CPU, aciertos de caché, conexiones de PostgreSQL).

## CAPÍTULOS IV Y V (se escriben durante la construcción)

**CAPÍTULO IV. IMPLEMENTACIÓN Y DESPLIEGUE**

- 4.1 Entorno de desarrollo y proceso SDD (constitución, especificaciones, planes y tareas por módulo)
- 4.2 Implementación de los servicios y del frontend
- 4.3 Implementación del asistente IA
- 4.4 Implementación de la caché y de la escalabilidad de base de datos
- 4.5 Configuración del dominio, DNS y CDN
- 4.6 Pipeline de CI/CD
- 4.7 Despliegue en AWS y verificación

**CAPÍTULO V. PRUEBAS Y RESULTADOS**

- 5.1 Pruebas unitarias y de integración
- 5.2 Pruebas End to End
- 5.3 Pruebas de carga con k6: objetivo, herramientas, procedimiento y análisis de resultados
- 5.4 Evaluación de los escenarios de calidad

**Conclusiones, recomendaciones, referencias y anexos** (repositorio en GitHub, especificaciones, ADRs y capturas).

## Referencias

**Consultadas para esta versión**

- [KOM: cómo integrar Culqi, comisiones y llaves de prueba](https://kom.pe/como-integrar-culqi-woocommerce-peru/)
- [Culqi: manual de integración con WooCommerce (ambiente de integración y tarjetas de prueba)](https://docs.culqi.com/pdf/manual_woocommerce.pdf)
- [Mercado Pago Developers: compras de prueba](https://www.mercadopago.com.br/developers/es/docs/checkout-pro/integration-test/test-purchases)
- [Cloudflare Stream: agregar y generar subtítulos](https://developers.cloudflare.com/stream/edit-videos/adding-captions/)
- [GitHub Spec Kit: flujo de desarrollo guiado por especificaciones](https://github.github.com/spec-kit/reference/agentic-sdd.html)
- [AWS Free Tier: preguntas frecuentes](https://aws.amazon.com/free/faqs/)

**Bibliografía base para el marco teórico** (verifica la edición que use tu biblioteca)

- Bass, L., Clements, P. y Kazman, R. (2021). *Software Architecture in Practice* (4.ª ed.). Addison-Wesley.
- Brown, S. *The C4 model for visualising software architecture*. c4model.com.
- Cockburn, A. (2005). *Hexagonal Architecture* (Ports and Adapters).
- Lewis, P. et al. (2020). Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks. *NeurIPS 2020*.
- Little, J. D. C. (1961). A Proof for the Queuing Formula: L = λW. *Operations Research*, 9(3).
- Nygard, M. (2011). *Documenting Architecture Decisions*.
- Lewis, J. y Fowler, M. (2014). *Microservices*. martinfowler.com.
