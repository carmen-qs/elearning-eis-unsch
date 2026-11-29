-- UID del video de Cloudflare Stream de cada clase. No se expone en la API pública: solo el endpoint
-- interno de temario (con token de servicio) y el docente dueño lo manejan.
ALTER TABLE "catalog"."lessons" ADD COLUMN "stream_video_uid" VARCHAR(64);
