# auth

Autenticación, sesiones y roles de la plataforma (registro, verificación de correo, inicio y
cierre de sesión, recuperación de contraseña, límite de 2 sesiones, bloqueo por fuerza bruta,
acceso sospechoso y roles). El contrato está en [`openapi.yaml`](openapi.yaml) y el diseño en
[`specs/001-modulo-autenticacion/`](../../specs/001-modulo-autenticacion/).

## Desarrollo

```bash
pnpm install
cp .env.example .env                       # y completa JWT_* con generate-dev-keys.mjs
node services/auth/scripts/generate-dev-keys.mjs
pnpm infra:up
pnpm --filter @eis/auth prisma:migrate     # usa DIRECT_URL (conexión directa, sin PgBouncer)
pnpm --filter @eis/auth dev
```

```bash
pnpm --filter @eis/auth test                      # unitarias
pnpm --filter @eis/auth test:coverage             # con umbral de 70 % en domain y application
pnpm --filter @eis/auth test:integration          # Testcontainers (requiere Docker)
pnpm --filter @eis/auth test:integration:pgbouncer # la misma suite a través de PgBouncer
```

## Incorporación de docentes (spec 017, [ADR-025](../../docs/adr/ADR-025-incorporacion-docentes-y-revision-de-cambios.md))

- **Postulación**: `POST /teacher-applications` y `GET /teacher-applications/me` (cuenta verificada). La Dirección la
  revisa en `GET /director/teacher-applications` y la aprueba o rechaza con motivo (`…/approve`, `…/reject`). Tras un
  rechazo se puede volver a postular a los `REAPPLY_AFTER_DAYS` días (30).
- **Invitación**: `POST /director/teacher-invitations` envía un enlace de un solo uso (`/invitacion/<token>`; solo se
  guarda su SHA-256) que vence a los `INVITATION_TTL_DAYS` días (7). Reenviar (`…/resend`) invalida el enlace anterior;
  revocar (`…/revoke`) lo anula. `GET /invitations/{token}` muestra el estado y `POST …/accept` crea la cuenta docente
  verificada o, con sesión del mismo correo, da el rol a la cuenta existente.
- **Docentes**: `GET /director/teachers` y `DELETE /director/teachers/{userId}` (quitar el rol; 409
  `TEACHER_HAS_ACTIVE_COURSES` si tiene cursos activos según el catálogo, y cierra sus sesiones).
- **Historial**: `GET /director/onboarding-events` (eventos de `security_events`, que solo admite inserciones por
  trigger). Los correos van por el stream `notifications:email` (Mailpit en local).

## Geolocalización (acceso sospechoso)

El país de cada IP se resuelve **en local** con [`geoip-lite`](https://github.com/geoip-lite/node-geoip):
no hay servicios externos, llamadas de red ni costo por consulta. La base va dentro del paquete y
la imagen Docker la conserva (se instala con `pnpm deploy --prod`).

### Atribución y licencia de los datos

> This product includes GeoLite2 data created by MaxMind, available from
> [http://www.maxmind.com](http://www.maxmind.com).

Los datos GeoLite2 de MaxMind se distribuyen bajo la licencia
[Creative Commons Attribution-ShareAlike 4.0](https://creativecommons.org/licenses/by-sa/4.0/legalcode)
(`LICENSE` de `geoip-lite`, sección _DATABASES LICENSE_). Esa licencia **exige atribución**, y la
atribución debe aparecer en la documentación del producto que usa la base: es el texto de arriba. El
código de `geoip-lite` es Apache-2.0. La condición _ShareAlike_ alcanza a la base de datos y a sus
adaptaciones, no al código de este servicio.

Notas operativas:

- La base **no se actualiza sola**: cambia al actualizar el paquete. MaxMind no permite distribuir la
  última versión dentro del paquete; para refrescarla se necesita una licencia gratuita de MaxMind
  (`npm run-script updatedb license_key=...` dentro de `geoip-lite`). Es una tarea manual de
  mantenimiento, no una dependencia en tiempo de ejecución.
- GeoLite es una base gratuita y menos precisa que la comercial: el país es una pista para marcar
  sesiones, nunca un motivo para bloquear a una persona (FR-012).
- Proceso: ~135 MB de RSS por proceso para cargar la base, tenlo en cuenta al dimensionar contenedores.
