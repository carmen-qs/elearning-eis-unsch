-- Spec 017 (FR-024): el registro de eventos es de solo anexar. El REVOKE no alcanza si la aplicación se conecta con un
-- superusuario (Postgres local), así que un disparador rechaza UPDATE y DELETE para cualquier rol. TRUNCATE (solo en
-- pruebas y mantenimiento) no dispara reglas por fila.
CREATE FUNCTION "auth"."forbid_security_event_change"() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'auth.security_events es de solo anexar' USING ERRCODE = 'insufficient_privilege';
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER "security_events_append_only"
    BEFORE UPDATE OR DELETE ON "auth"."security_events"
    FOR EACH ROW EXECUTE FUNCTION "auth"."forbid_security_event_change"();
