-- Spec 017 (FR-024): la auditoría de cursos es de solo anexar. El REVOKE no alcanza si la aplicación se conecta con un
-- superusuario (Postgres local), así que un disparador rechaza UPDATE y DELETE para cualquier rol.
CREATE FUNCTION "catalog"."forbid_audit_change"() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'catalog.audit_log es de solo anexar' USING ERRCODE = 'insufficient_privilege';
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER "audit_log_append_only"
    BEFORE UPDATE OR DELETE ON "catalog"."audit_log"
    FOR EACH ROW EXECUTE FUNCTION "catalog"."forbid_audit_change"();
