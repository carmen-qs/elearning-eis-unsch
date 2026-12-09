# Quickstart: validar el rediseño (014)

Requisitos: Node 22, pnpm, Docker Desktop abierto (la estudiante lo abre), `.env` local con las
llaves de integración de Culqi. Nada se ejecuta en AWS.

## 1. Pruebas automáticas (sin Docker)

```bash
pnpm --filter @eis/web test        # unitarias: tema, categorías, «no se trató», puntos, tokens
pnpm --filter @eis/web typecheck
pnpm --filter @eis/web lint
pnpm --filter @eis/web e2e         # suite completa; axe en claro y en oscuro en cada ruta
```

Esperado: todo en verde; `expectAccessible` reporta 0 violaciones en ambos modos.

## 2. Pila local y vista manual

```bash
.local-evidencias/dc.sh up -d --build web   # solo reconstruye la web
```

Abrir http://localhost:8080 y comprobar:

1. Portada: hero violeta con círculos coral y ámbar, puntos en movimiento, buscador grande, chips,
   tarjetas con bloque de color por categoría.
2. Botón luna → todo oscuro; recargar → sigue oscuro sin destello; botón sol → claro.
3. `/cursos`: chips y formulario de filtros; «Bases de datos» filtra.
4. Ingresar como estudiante de demostración → clase: video izquierda, asistente derecha, barra
   verde; preguntar algo tratado (chip coral «▶ mm:ss» que mueve el video) y algo no tratado
   (aviso ámbar).
5. Docente y Dirección: tablas, formularios y avisos con el nuevo estilo en ambos modos.

## 3. CPU del fondo animado

```bash
node .local-evidencias/cpu-puntos.mjs   # 10 s visible / oculta / movimiento reducido
```

Esperado: ≈5 % de un núcleo o menos visible; ~0 % oculta y con movimiento reducido.

## 4. Precios y Culqi

```bash
node .local-evidencias/precios-demo.mjs      # 10, 19, 29, 39, 49 (aprobados por la Dirección)
node .local-evidencias/culqi-10.mjs          # compra del curso de S/ 10 con tarjeta de prueba
```

Esperado: catálogo con los nuevos precios; compra aprobada y visible en «Mis compras» por S/ 10,00.

## 5. Capturas

```bash
FASE=antes   node .local-evidencias/cap-ui.mjs   # antes de tocar la interfaz
FASE=despues node .local-evidencias/cap-ui.mjs   # al terminar
```

Resultado en `.local-evidencias/ui/{antes,despues}/<pantalla>-<claro|oscuro>[-movil].png`.
