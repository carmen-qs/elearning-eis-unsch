# ADR-015: Caché de dos niveles e invalidación por versión en el catálogo

- **Estado**: propuesta (se aprueba con el plan de la especificación 002)
- **Fecha**: 2026-11-27

## Contexto

El catálogo es la parte más consultada y recibe picos de miles de visitantes sobre unos pocos
cursos. SC-004 exige que una publicación o edición se vea en menos de 5 minutos, y el principio VI
que las lecturas vayan a réplica o caché.

## Decisión

1. **Origen**: caché Redis cache-aside (detalle, listado y reseñas) con TTL de 240–300 s, single-flight
   con `SET NX` contra la estampida y claves **versionadas**; invalidar es incrementar la versión.
2. **Borde**: cabeceras `Cache-Control` públicas en los `GET` públicos (`s-maxage=60`,
   `stale-while-revalidate=120`) y purga mediante el puerto `CdnPurger`: **por URL** de forma
   predeterminada (plan gratuito de Cloudflare) y por `Cache-Tag` como opción configurable.
3. **Fiabilidad**: la invalidación, la purga y los eventos salen de un **outbox transaccional** (ADR-016)
   procesado por un relé con reintentos.
4. **Falla abierta** en las lecturas públicas si Redis cae (leen la base de datos con coalescencia
   en proceso); lo contrario de `auth-guard` (ADR-013), porque aquí el dato es público.

## Consecuencias

- Crear o editar una reseña **no** invalida el listado (se actualiza por TTL); ocultar una reseña sí.
- Con el borde activo, el peor caso de obsolescencia sin purga es TTL del origen (≤ 300 s) más el del
  borde (≤ 180 s). SC-004 se cumple cuando la invalidación funciona; si no, hay una alerta por el
  retraso del outbox. `swr=300`, como se pidió inicialmente, daría 360 s y se descartó por defecto.
- La purga por URL no alcanza las combinaciones de filtros del listado que no se pueden enumerar; esas caducan por `s-maxage + swr` (≤ 180 s).
- Dos lecturas a Redis por petición (versión y valor).
- El cliente web debe construir URLs canónicas para que el borde las cachee bien.

## Alternativas descartadas

`DEL` por patrón (no escala), TTL corto sin invalidación (incumple FR-028), publicar tras el commit
sin outbox (pierde invalidaciones y eventos), caché en memoria de la instancia (rompe la coherencia).
