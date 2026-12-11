-- Spec 017 (T092): un video que estuvo listo pudo firmarse para alguien. progress guarda el temario de los alumnos
-- hasta 5 min y la URL firmada vale 15 min, así que sus objetos se borran 20 min después de quitarlo (reemplazo
-- aprobado, clase o curso borrados). Las subidas sin terminar o rechazadas nunca se sirvieron: se borran al instante.
CREATE OR REPLACE FUNCTION "catalog"."queue_video_deletion"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO catalog.video_deletions (video_id, requested_at)
  VALUES (OLD.id, CASE WHEN OLD.status = 'ready' THEN now() + interval '20 minutes' ELSE now() END)
  ON CONFLICT DO NOTHING;
  RETURN OLD;
END $$;
