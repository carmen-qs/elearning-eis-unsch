# Plataforma E-learning EIS-UNSCH Constitution

## Core Principles

### I. Alta concurrencia y servicios sin estado
Todo servicio MUST ser sin estado y escalar horizontalmente. Ningún dato de sesión ni estado de
negocio MUST vivir en la memoria o el disco de una instancia; el estado va a PostgreSQL o Redis.
Cualquier instancia MUST poder atender cualquier petición y reiniciarse sin pérdida de datos.
Rationale: la plataforma debe soportar picos de concurrencia añadiendo instancias.

### II. Arquitectura hexagonal con puertos y adaptadores
Cada servicio MUST organizarse en `domain`, `application`, `infrastructure` y `http`. `domain`
MUST NOT depender de frameworks ni de infraestructura. Los servicios externos (pagos, video, LLM,
correo) MUST usarse mediante puertos, con un adaptador real y uno falso para pruebas.
Rationale: permite probar la lógica sin red y cambiar de proveedor sin tocar el dominio.

### III. Especificación primero (NON-NEGOTIABLE)
Ningún código MUST escribirse sin spec, plan y tareas aprobadas. El flujo es
spec → plan → tareas → implementación, con aprobación explícita en cada etapa.
Rationale: evita construir lo equivocado y deja trazabilidad de cada decisión.

### IV. Prueba primero
Las pruebas MUST escribirse antes que la implementación y fallar primero. La cobertura mínima en
`domain` y `application` MUST ser 70 %. Cada endpoint MUST tener una prueba de integración.
Rationale: protege la lógica de negocio y los contratos ante cambios.

### V. Contratos primero
Cada servicio MUST documentar su API en `openapi.yaml` antes de implementarla, y MUST mantenerlo
sincronizado con el código. Un cambio de API MUST actualizar primero el contrato.
Rationale: los equipos y servicios consumidores pueden avanzar contra un contrato estable.

### VI. Datos: réplica, caché y esquemas por servicio
Las lecturas MUST ir a réplica o caché y las escrituras al primario. Cada servicio MUST tener su
propio esquema de PostgreSQL y NO MUST acceder a esquemas de otros servicios. Las migraciones
MUST estar versionadas en el repositorio y aplicarse de forma reproducible. El acceso MUST pasar
por PgBouncer.
Rationale: aísla servicios, descarga el primario y permite evolucionar el esquema con seguridad.

### VII. Seguridad
No MUST haber secretos en el repositorio. Toda entrada MUST validarse en el borde. Las
contraseñas MUST almacenarse con argon2. Los JWT MUST ser de corta duración.
Rationale: reduce el impacto de filtraciones y de entradas maliciosas.

### VIII. Experiencia de usuario
La interfaz MUST estar en español, cumplir WCAG 2.1 AA y ser responsive.
Rationale: la audiencia es hispanohablante y debe poder usar la plataforma desde cualquier
dispositivo y con tecnologías de apoyo.

### IX. Observabilidad
Los logs MUST ser JSON estructurado e incluir un id de petición. Cada servicio MUST exponer
`GET /health`.
Rationale: facilita diagnosticar problemas y que el orquestador verifique el estado.

### X. Simplicidad y costo
Se MUST elegir la opción más simple que cumpla el requisito y que funcione con capas gratuitas o
de bajo costo. Cualquier complejidad adicional MUST justificarse por escrito en el plan.
Rationale: el proyecto es académico y con presupuesto limitado.

## Restricciones Técnicas y de Seguridad

- Stack: monorepo pnpm + Turborepo, Node 22, Express + TypeScript (servicios), Next.js (web),
  PostgreSQL 16 con pgvector, PgBouncer en modo transacción, Redis 7, nginx como gateway.
- TypeScript en modo estricto; lint y typecheck MUST pasar en CI antes de integrar.
- Variables de entorno para toda configuración; `.env.example` MUST contener solo marcadores.
- Un servicio MUST comunicarse con otro solo por su API pública o por mensajería, nunca por su
  base de datos.

## Flujo de Desarrollo y Puertas de Calidad

- Todo cambio entra por pull request con CI en verde (install, lint, typecheck y pruebas).
- La revisión MUST verificar el cumplimiento de esta constitución y la existencia de spec, plan y
  tareas aprobadas.
- Un PR que cambie una API MUST incluir el cambio en `openapi.yaml`.
- Los ADR en `docs/adr` MUST registrar las decisiones arquitectónicas relevantes.

## Governance

Esta constitución prevalece sobre cualquier otra práctica del proyecto. Una enmienda MUST
proponerse por PR, documentar su motivación, ser aprobada por el equipo e incluir un plan de
migración si afecta código existente. El versionado es semántico: MAJOR para eliminar o redefinir
principios de forma incompatible, MINOR para añadir principios o ampliar materialmente su guía,
PATCH para aclaraciones. Toda revisión de PR MUST verificar el cumplimiento; las desviaciones MUST
justificarse por escrito en el plan. La guía de desarrollo diaria está en `AGENTS.md`.

**Version**: 1.0.0 | **Ratified**: 2026-11-26 | **Last Amended**: 2026-11-26
