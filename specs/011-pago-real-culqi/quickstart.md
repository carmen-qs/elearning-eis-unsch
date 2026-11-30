# Quickstart: validar el pago con Culqi

**Prerrequisitos**: `.env` con `PAYMENT_GATEWAY=culqi`, `CULQI_PUBLIC_KEY=pk_test_…`, `CULQI_SECRET_KEY=sk_test_…`; stack levantado (`.local-evidencias/dc.sh up -d`); estudiante de demostración con correo verificado; túnel con `cloudflared tunnel --url http://localhost:8080`.

1. **Config**: `GET /api/purchase/purchases/config` devuelve `gateway: culqi` y la llave pública.
2. **Aprobado**: en `/comprar/<curso>`, pagar con la tarjeta de venta exitosa de https://docs.culqi.com/es/documentacion/pagos-online/tarjetas-de-prueba. Esperado: "Pago exitoso", curso en "Mis cursos", cargo visible en el CulqiPanel (entorno de integración) con `metadata.payment_id`.
3. **Rechazado**: tarjeta de fondos insuficientes → mensaje en español, sin matrícula; se puede reintentar.
4. **Yape**: celular `900 000 001`, código de 6 dígitos cualquiera → aprobado.
5. **3DS**: tarjeta de 3DS con el correo `review@culqi.com` → "Verificando con tu banco" → resultado.
6. **Doble clic**: dos `POST /purchases` simultáneos con la misma `Idempotency-Key` → 1 cargo en el panel, 1 matrícula.
7. **Webhook**: registrar `https://<túnel>.trycloudflare.com/api/purchase/webhooks/payment` en CulqiPanel → Desarrollo → Webhooks (evento `charge.creation.succeeded`); repetir un aviso con `curl` → sin efectos duplicados; enviar uno inventado → ignorado.
8. **CI**: `pnpm --filter @eis/purchase test` y `pnpm --filter web test:e2e` con `PAYMENT_GATEWAY=fake`, sin red hacia Culqi.
