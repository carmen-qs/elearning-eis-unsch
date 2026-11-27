# Feature Specification: Módulo de Autenticación

**Feature Branch**: `001-modulo-autenticacion`

**Created**: 2026-11-26

**Status**: Draft

**Input**: User description: "Módulo de Autenticación. Los estudiantes, docentes y la Dirección de Escuela se registran con nombre, correo y contraseña, y verifican su correo antes de poder comprar o inscribirse. Inician y cierran sesión, y pueden recuperar su contraseña por correo. Cada cuenta tiene un rol: estudiante, docente o Dirección. Para evitar cuentas compartidas, una cuenta puede tener como máximo 2 sesiones activas: al iniciar una tercera se cierra la más antigua y se avisa al usuario. Se registra el dispositivo y la IP de cada sesión, y se marca como sospechoso el acceso simultáneo desde ubicaciones incompatibles. Tras 5 intentos fallidos de inicio de sesión en un minuto, se bloquea temporalmente el acceso por IP y por cuenta. El inicio de sesión debe responder rápido incluso cuando miles de usuarios entran a la vez, por ejemplo al abrir la inscripción de un curso popular."

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Registro y verificación de correo (Priority: P1)

Una persona nueva crea su cuenta con nombre, correo y contraseña. Recibe un correo con un
enlace de verificación. Mientras no verifique su correo puede iniciar sesión y explorar, pero no
puede comprar ni inscribirse.

**Why this priority**: Sin cuentas verificadas no hay compras ni inscripciones; es la puerta de
entrada de toda la plataforma.

**Independent Test**: Registrar una cuenta, comprobar que no puede comprar, abrir el enlace del
correo y comprobar que la restricción desaparece.

**Acceptance Scenarios**:

1. **Given** una persona sin cuenta, **When** envía nombre, correo válido y contraseña que cumple
   las reglas, **Then** se crea la cuenta con rol estudiante, queda "sin verificar" y recibe un
   correo de verificación.
2. **Given** una cuenta sin verificar, **When** intenta comprar o inscribirse, **Then** se le
   rechaza con un mensaje que explica que debe verificar su correo.
3. **Given** un enlace de verificación vigente, **When** la persona lo abre, **Then** la cuenta
   pasa a "verificada" y puede comprar e inscribirse.
4. **Given** un enlace de verificación vencido o ya usado, **When** se abre, **Then** se informa
   el motivo y se ofrece reenviar un enlace nuevo.
5. **Given** un correo ya registrado, **When** alguien intenta registrarse con él, **Then** se
   rechaza el registro sin revelar datos de la cuenta existente más allá de que el correo ya
   está en uso.

---

### User Story 2 - Inicio y cierre de sesión (Priority: P1)

Un usuario inicia sesión con su correo y contraseña, usa la plataforma y cierra sesión cuando
termina. El inicio de sesión responde rápido incluso con miles de usuarios entrando a la vez.

**Why this priority**: Es el flujo más frecuente y el que soporta los picos de carga, como la
apertura de inscripción de un curso popular.

**Independent Test**: Iniciar sesión con credenciales válidas e inválidas, cerrar sesión y
comprobar que la sesión ya no es válida; repetir bajo carga simulada.

**Acceptance Scenarios**:

1. **Given** una cuenta existente, **When** el usuario ingresa credenciales correctas, **Then**
   accede con su rol y su sesión queda activa.
2. **Given** credenciales incorrectas, **When** el usuario intenta ingresar, **Then** se rechaza
   con un mensaje genérico que no revela si el correo existe.
3. **Given** una sesión activa, **When** el usuario cierra sesión, **Then** esa sesión deja de
   ser válida de inmediato en cualquier dispositivo o instancia del sistema.
4. **Given** miles de usuarios iniciando sesión a la vez, **When** se abre la inscripción de un
   curso popular, **Then** se cumple SC-003: el 95 % ingresa en menos de 3 segundos y menos del 1 % recibe un error del sistema.

---

### User Story 3 - Límite de 2 sesiones activas (Priority: P2)

Para evitar cuentas compartidas, cada cuenta puede tener como máximo 2 sesiones activas. Al
iniciar una tercera, se cierra la más antigua y se avisa al usuario.

**Why this priority**: Protege los ingresos y la integridad de los certificados, pero la
plataforma funciona sin él.

**Independent Test**: Iniciar sesión en tres dispositivos con la misma cuenta y comprobar que el
primero queda cerrado y que el usuario recibe el aviso.

**Acceptance Scenarios**:

1. **Given** una cuenta con 2 sesiones activas, **When** inicia una tercera, **Then** la sesión
   más antigua se cierra y la nueva queda activa.
2. **Given** la sesión cerrada por este motivo, **When** su dispositivo hace una petición,
   **Then** se le informa que su sesión fue cerrada por abrirse otra y se le pide ingresar de
   nuevo.
3. **Given** el cierre de la sesión más antigua, **When** el usuario inicia la tercera, **Then**
   se le avisa claramente cuál sesión (dispositivo y fecha) fue cerrada.
4. **Given** una cuenta con 1 sesión activa, **When** inicia una segunda, **Then** ambas
   permanecen activas.

---

### User Story 4 - Recuperación de contraseña (Priority: P2)

Un usuario que olvidó su contraseña solicita un enlace por correo, define una nueva y vuelve a
ingresar.

**Why this priority**: Evita el abandono y la carga de soporte; no bloquea el resto del flujo.

**Independent Test**: Solicitar la recuperación, usar el enlace del correo, cambiar la
contraseña e iniciar sesión con la nueva.

**Acceptance Scenarios**:

1. **Given** un correo registrado o no, **When** se solicita recuperación, **Then** se muestra
   siempre el mismo mensaje de confirmación; si la cuenta existe, se envía el correo.
2. **Given** un enlace de recuperación vigente, **When** el usuario define una contraseña válida,
   **Then** la contraseña cambia y el enlace deja de servir.
3. **Given** un cambio de contraseña exitoso, **When** se completa, **Then** todas las sesiones
   activas de esa cuenta se cierran.
4. **Given** un enlace vencido o ya usado, **When** se abre, **Then** se rechaza y se ofrece
   solicitar uno nuevo.

---

### User Story 5 - Protección contra fuerza bruta (Priority: P2)

Tras 5 intentos fallidos de inicio de sesión en un minuto, se bloquea temporalmente el acceso
por IP y por cuenta.

**Why this priority**: Evita el robo de cuentas, sin impedir el uso normal.

**Independent Test**: Provocar 5 fallos en un minuto y comprobar que el siguiente intento, aun
con la contraseña correcta, es rechazado hasta que termine el bloqueo.

**Acceptance Scenarios**:

1. **Given** 5 intentos fallidos en un minuto contra una misma cuenta, **When** se intenta un
   sexto, **Then** se rechaza por bloqueo temporal de la cuenta, aunque la contraseña sea
   correcta.
2. **Given** 5 intentos fallidos en un minuto desde una misma IP, **When** se intenta un sexto
   desde esa IP contra cualquier cuenta, **Then** se rechaza por bloqueo temporal de la IP.
3. **Given** un bloqueo vigente, **When** termina su duración, **Then** el acceso se restablece
   sin intervención.
4. **Given** un bloqueo, **When** se rechaza el intento, **Then** el mensaje indica cuánto
   esperar sin revelar si la cuenta existe.

---

### User Story 6 - Registro de sesiones y detección de acceso sospechoso (Priority: P3)

Cada sesión guarda el dispositivo y la IP. Si una cuenta tiene accesos simultáneos desde
ubicaciones incompatibles, la sesión se marca como sospechosa para su revisión.

**Why this priority**: Aporta señales para detectar cuentas compartidas; es de apoyo y no
bloquea el uso.

**Independent Test**: Abrir dos sesiones de una cuenta desde ubicaciones muy distantes y
comprobar que quedan marcadas como sospechosas.

**Acceptance Scenarios**:

1. **Given** un inicio de sesión, **When** se crea la sesión, **Then** se registran el
   dispositivo, la IP y la fecha.
2. **Given** dos sesiones activas de una misma cuenta desde ubicaciones geográficamente
   incompatibles, **When** se detecta la segunda, **Then** se marcan como sospechosas.
3. **Given** una sesión sospechosa, **When** la Dirección consulta las sesiones de una cuenta,
   **Then** ve el dispositivo, la IP, las fechas y la marca de sospecha.
4. **Given** una sesión marcada como sospechosa, **When** se marca, **Then** el usuario no es
   bloqueado automáticamente.

---

### User Story 7 - Roles de cuenta (Priority: P2)

Cada cuenta tiene un rol: estudiante, docente o Dirección. El rol determina qué puede hacer en
la plataforma.

**Why this priority**: Los demás módulos dependen del rol para autorizar acciones.

**Independent Test**: Iniciar sesión con una cuenta de cada rol y comprobar que el rol se
informa correctamente a los demás módulos.

**Acceptance Scenarios**:

1. **Given** una cuenta recién registrada, **When** se crea, **Then** su rol es estudiante.
2. **Given** un usuario con rol Dirección, **When** asigna el rol docente o Dirección a otra
   cuenta, **Then** el cambio se aplica y queda registrado quién lo hizo y cuándo.
3. **Given** un usuario sin rol Dirección, **When** intenta cambiar roles, **Then** se rechaza.

---

### Edge Cases

- Registro con correo mal formado, contraseña débil o nombre vacío: se rechaza indicando qué
  campo corregir.
- Correos con diferencias de mayúsculas o espacios: se tratan como el mismo correo.
- Inicio de sesión simultáneo en la misma cuenta desde dos dispositivos (condición de carrera
  por el límite de 2 sesiones): nunca debe haber más de 2 sesiones activas.
- Pico de inicios de sesión que supera la capacidad: el sistema se degrada con mensajes claros,
  sin perder cuentas ni sesiones.
- Un atacante que falla 5 veces con la cuenta de otra persona: puede bloquear a la víctima. El
  bloqueo es temporal y la víctima puede recuperar acceso restableciendo su contraseña.
- Reenvío repetido de correos de verificación o recuperación: se limita para evitar abuso.
- Fallo del servicio de correo: la cuenta se crea y se permite reintentar el envío.
- Sesión expirada por inactividad o por vigencia máxima: se pide ingresar de nuevo.
- Usuario que cambia de red (IP) con una sesión activa: no cierra su sesión por sí solo.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: El sistema MUST permitir registrarse con nombre, correo y contraseña.
- **FR-002**: El sistema MUST validar toda entrada: formato de correo, reglas de contraseña y
  nombre no vacío.
- **FR-003**: El sistema MUST impedir dos cuentas con el mismo correo, sin distinguir
  mayúsculas ni espacios sobrantes.
- **FR-004**: El sistema MUST almacenar las contraseñas de forma que no puedan recuperarse en
  texto claro.
- **FR-005**: El sistema MUST enviar un correo de verificación tras el registro, con un enlace
  de un solo uso y vigencia limitada, y permitir reenviarlo.
- **FR-006**: El sistema MUST impedir comprar e inscribirse a cuentas con correo sin verificar,
  y permitirles iniciar sesión y explorar.
- **FR-007**: El sistema MUST permitir iniciar y cerrar sesión; cerrar sesión MUST invalidar de
  inmediato esa sesión en todo el sistema.
- **FR-008**: El sistema MUST mantener la información de sesión fuera de la memoria de
  cualquier instancia, para que cualquier instancia pueda atender cualquier petición.
- **FR-009**: El sistema MUST permitir máximo 2 sesiones activas por cuenta; al iniciar una
  tercera MUST cerrar la más antigua y avisar al usuario.
- **FR-010**: El sistema MUST garantizar el límite de 2 sesiones aun con inicios de sesión
  simultáneos de la misma cuenta.
- **FR-011**: El sistema MUST registrar para cada sesión el dispositivo, la IP y las fechas de
  inicio y fin.
- **FR-012**: El sistema MUST marcar como sospechosas las sesiones simultáneas de una cuenta
  desde ubicaciones incompatibles, sin bloquear automáticamente al usuario.
- **FR-013**: El sistema MUST bloquear temporalmente el acceso por cuenta y por IP tras 5
  intentos fallidos en un minuto, durante 15 minutos.
- **FR-014**: El sistema MUST mostrar mensajes de error que no revelen si un correo está
  registrado en el inicio de sesión ni en la recuperación de contraseña.
- **FR-015**: El sistema MUST permitir recuperar la contraseña por correo con un enlace de un
  solo uso y vigencia limitada, y cerrar todas las sesiones al completar el cambio.
- **FR-016**: El sistema MUST asignar a cada cuenta exactamente un rol: estudiante, docente o
  Dirección; el registro público crea cuentas estudiante.
- **FR-017**: El sistema MUST permitir que solo la Dirección asigne los roles docente y
  Dirección, y MUST registrar quién hizo el cambio y cuándo.
- **FR-018**: El sistema MUST informar la identidad y el rol del usuario autenticado a los demás
  módulos para que autoricen sus acciones.
- **FR-019**: El sistema MUST registrar eventos de seguridad (registro, inicio y cierre de
  sesión, fallos, bloqueos, cierres por límite, cambios de contraseña y de rol, marcas de
  sospecha) sin guardar contraseñas ni enlaces completos.
- **FR-020**: El sistema MUST limitar el reenvío de correos de verificación y recuperación por
  cuenta e IP.
- **FR-021**: Los mensajes y correos dirigidos al usuario MUST estar en español.
- **FR-022**: La Dirección MUST poder consultar las sesiones de una cuenta, con dispositivo,
  IP, fechas y marca de sospecha.
- **FR-023**: La Dirección MUST poder consultar los eventos de seguridad, de forma paginada y
  filtrable por usuario, tipo de evento y rango de fechas; ningún otro rol puede hacerlo.

### Key Entities

- **Cuenta**: persona registrada; nombre, correo, estado de verificación, rol, fecha de
  creación.
- **Rol**: estudiante, docente o Dirección; define lo que la cuenta puede hacer.
- **Sesión**: periodo de acceso de una cuenta; dispositivo, IP, fecha de inicio, fecha de fin,
  motivo de cierre, marca de sospecha. Una cuenta tiene como máximo 2 activas.
- **Token de verificación de correo**: enlace de un solo uso con vigencia limitada, ligado a
  una cuenta.
- **Token de recuperación de contraseña**: enlace de un solo uso con vigencia limitada, ligado a
  una cuenta.
- **Intento de inicio de sesión**: resultado, IP y cuenta objetivo, con fecha; base del
  bloqueo temporal.
- **Evento de seguridad**: registro de auditoría de acciones sensibles.
- **Cambio de rol**: quién, a quién, de qué rol a cuál y cuándo.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: Una persona nueva completa el registro en menos de 2 minutos, sin contar la
  verificación del correo.
- **SC-002**: El 95 % de los inicios de sesión se completa en menos de 1 segundo con carga normal
  (hasta 50 inicios de sesión por segundo).
- **SC-003**: Con 5 000 usuarios iniciando sesión en un minuto, el 95 % lo logra en menos de 3
  segundos y menos del 1 % recibe un error del sistema.
- **SC-004**: Ninguna cuenta supera jamás 2 sesiones activas, ni siquiera con inicios de sesión
  simultáneos.
- **SC-005**: El 100 % de las sesiones cerradas por el límite genera un aviso visible al
  usuario.
- **SC-006**: Tras 5 fallos en un minuto, el 100 % de los intentos siguientes se rechaza
  durante el bloqueo, y el acceso se restablece solo al terminar.
- **SC-007**: Ninguna cuenta sin correo verificado logra comprar o inscribirse.
- **SC-008**: Una sesión cerrada deja de ser aceptada por el sistema en menos de 5 segundos.
- **SC-009**: El 90 % de los usuarios que solicita recuperar su contraseña logra volver a
  ingresar al primer intento.
- **SC-010**: El 100 % de las acciones de seguridad listadas queda registrado y es consultable
  por la Dirección.

## Assumptions

- El registro público crea siempre cuentas de estudiante; los roles docente y Dirección los
  asigna la Dirección (ver FR-016 y FR-017). Alguien con rol Dirección debe existir desde el
  inicio, creado fuera del flujo público (arranque inicial de la plataforma).
- El bloqueo temporal dura 15 minutos.
- Los enlaces de verificación vencen en 24 horas y los de recuperación en 1 hora.
- La contraseña exige un mínimo de 10 caracteres; no se imponen otras reglas de composición.
- Una sesión expira tras un periodo de inactividad y tiene una vigencia máxima, valores que se
  definen en la planificación.
- "Ubicaciones incompatibles" significa que dos sesiones activas de la cuenta se inician desde
  países distintos dentro de una ventana de 1 hora (configurable). No se calculan distancias.
- El aviso de cierre de sesión por límite se muestra al usuario en la sesión nueva y en la
  sesión cerrada al reintentar; no se envía por correo.
- Quedan fuera de este módulo: ingreso con proveedores externos (Google, etc.), autenticación
  de dos factores, eliminación de cuenta y perfil de usuario más allá del nombre.
- Depende de un servicio de envío de correo; el módulo funciona con su versión de prueba
  mientras no exista el real. Este módulo publica el evento de correo con idioma `es`; la
  plantilla en español y el envío real los implementará `notification-worker` en otra feature,
  y hasta entonces no hay entrega real de correos.
- La compra e inscripción las implementan otros módulos, que consultan la verificación y el rol
  informados por este módulo.
