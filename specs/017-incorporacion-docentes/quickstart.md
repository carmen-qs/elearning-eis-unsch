# Quickstart: validar la incorporación de docentes (017)

Detalles de API en [contracts/](contracts/) y del modelo en [data-model.md](data-model.md).

## Requisitos previos

- Stack local arriba: `pnpm infra:apps:up`, con imágenes reconstruidas una a una (auth, catalog, purchase, progress,
  ai-assistant, notification-worker, web).
- Migraciones nuevas de auth y catalog aplicadas.
- Mailpit en `http://localhost:8025`.
- Cuenta de la Dirección de la demo.

## Pruebas automatizadas

| Qué                            | Comando                                     | Esperado                                            |
| ------------------------------ | ------------------------------------------- | --------------------------------------------------- |
| Unidad y contrato por servicio | `pnpm --filter @eis/<svc> test`             | verde, cobertura ≥ 70 % en `domain` y `application` |
| Integración (Testcontainers)   | `pnpm --filter @eis/<svc> test:integration` | verde                                               |
| e2e hermética (fake gateway)   | `pnpm --filter @eis/web e2e`                | verde, con axe en modo claro y oscuro (SC-008)      |
| e2e de sistema (stack local)   | `pnpm --filter @eis/web e2e:sistema`        | verde (flujo de la sección 4)                       |

## Escenarios manuales

1. **Postulación (US1)**
   - Con una cuenta de alumno, abrir `/ensena` y enviar la solicitud: aparece «En revisión».
   - Como Dirección, en `/direccion/docentes` → Solicitudes, aprobar: en Mailpit llega «Tu solicitud para enseñar fue
     aprobada».
   - Al volver a ingresar, el alumno ve «Panel docente».
   - Con otra cuenta, el rechazo con motivo llega por correo y se ve en `/ensena`.
2. **Invitación (US2)**
   - Invitar «Nombre + correo nuevo»: abrir el enlace desde Mailpit, crear la contraseña y entrar al panel docente.
   - Abrir el mismo enlace otra vez: «Esta invitación ya fue usada».
   - Revocar otra invitación y abrirla: «Esta invitación fue revocada».
   - Reenviar: el enlace viejo deja de servir.
3. **Quitar el rol (US2)**
   - A un docente con un curso publicado: aparece el error que lista ese curso.
   - Tras transferir el curso, quitar el rol funciona y el docente pierde el panel en ≤ 15 min (o al volver a
     ingresar).
4. **Transferencia (US3)**
   - Transferir un curso publicado con video y alumnos.
   - En menos de 1 min, el catálogo y la clase muestran el nuevo nombre.
   - El alumno conserva su progreso y su video.
   - El nuevo docente lo ve en su panel; el anterior recibe 404 o 403.
5. **Revisión de todo cambio (US7)**
   - Como docente, en un curso publicado:
     - cambiar la descripción;
     - agregar una clase;
     - reemplazar el video de otra clase.
   - El alumno y un visitante siguen viendo lo anterior.
   - Como Dirección: ver las diferencias, reproducir el video nuevo con subtítulos y aprobar. El alumno ve lo nuevo.
   - Repetir con rechazo: lo publicado no cambia y el docente ve el motivo.
6. **Próximamente (US5)**
   - Pasar un curso a «Próximamente»: en el catálogo aparece la etiqueta, sin botón de compra.
   - Un intento de checkout responde 409.
   - Publicarlo: se puede comprar.
7. **Auditoría (US4)**
   - En `/direccion/docentes` → Historial aparecen las acciones de los pasos anteriores, con autor, afectado y fecha.

## Preparación de la fase A (US6)

```bash
node --env-file=.local-evidencias/fase-a.env scripts/demo/fase-a-docentes.mjs
```

- **Variables** (en un archivo local no versionado; ninguna se imprime): `DEMO_TEACHER_{1,2,3}_NAME`,
  `DEMO_TEACHER_{1,2,3}_EMAIL`, `DEMO_TEACHER_PASSWORD` y `DEMO_OLD_TEACHER_NAME`. La Dirección sale de
  `SEED_DIRECTOR_EMAIL` y `SEED_DIRECTOR_PASSWORD` en `.env`. El script se niega a correr fuera de `localhost`.
- **Verificación automática**: con las mismas variables, `pnpm --filter @eis/web e2e:sistema demo-fase-a`.
- **Esperado**:
  - 3 docentes creados por invitación;
  - SQL, Redes y Python transferidos;
  - los 4 cursos restantes de Rosa Tineo retirados;
  - los 2 certificados de prueba borrados.
- Una segunda ejecución no cambia nada.
- **Verificación**:
  - el catálogo muestra exactamente 3 cursos;
  - `curl -s localhost:8080/... | grep -c "Rosa Tineo"` da 0 en el catálogo, en los 3 detalles, en las clases y en la
    verificación de certificados;
  - la e2e de sistema lo comprueba (SC-007).
