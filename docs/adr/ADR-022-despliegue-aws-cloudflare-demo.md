# ADR-022: Despliegue del demo en AWS con Cloudflare, encendido solo cuando se usa

- **Estado**: aprobada (pendiente de la primera creación real, fase 5 de la spec 013)
- **Fecha**: 2026-12-09
- **Spec**: `specs/013-despliegue-aws-cloudflare/` (decisiones detalladas en `research.md` R1–R18)

## Contexto

La plataforma debe publicarse en `https://elearning.kawsayyuyay.site` para pruebas, la carga de la spec 014 y la
sustentación, con un presupuesto de estudiante. La cuenta de AWS y la zona de Cloudflare se comparten con otro
proyecto (kawsay), que no se debe tocar.

## Decisión

- **Infraestructura como código** (`infra/aws/terraform`), operada solo con `infra/aws/scripts/elearning.sh`, que
  exige el perfil `elearning` (usuario `elearning-deployer`) o uno de los roles OIDC `elearning-github-*`.
- **Encendido solo cuando se usa**: `apagar` deja 0 tareas, sin ALB ni registro DNS y con RDS detenida (≈ US$ 0,49
  por día); `encender` lo recupera en 10–15 min. Fargate Spot por defecto (≈ US$ 4,22/día) y on-demand para la
  sustentación (≈ US$ 6,78/día). El nivel `carga` (réplicas y 2 tareas mínimas) es solo para la spec 014.
- **Desviaciones frente a la propuesta**: una sola zona y sin réplica en nivel normal; SSM Parameter Store en
  lugar de Secrets Manager; subredes públicas sin NAT; SSL Full (strict) por una Configuration Rule solo para el
  hostname (no se cambia el SSL de la zona); TLS obligatorio hacia RDS.
- **Despliegue desde GitHub** sin llaves de larga duración (OIDC), solo manual (`deploy.yml`, `operar.yml`) y con
  aprobación en un environment protegido. `destruir` nunca se ofrece desde GitHub.

## Riesgo aceptado: permisos amplios en una cuenta compartida

Los roles `elearning-github-deploy` y `elearning-github-operar` ejecutan `terraform apply` del demo, que crea y
cambia recursos de muchos servicios (VPC, ECS, RDS, ElastiCache, ALB, ACM, SES, SSM, ECR, CloudWatch). Para no
mantener una política a medida durante la demo, tienen la política administrada `PowerUserAccess` más IAM
restringido a `role/elearning-demo-*`, `role/elearning-github-*` y al proveedor OIDC de GitHub.

**Riesgo**: `PowerUserAccess` no se limita a los recursos del demo. Un workflow comprometido (o un cambio malicioso
en el repositorio que se ejecute con esos roles) podría leer, cambiar o borrar recursos del proyecto kawsay en la
misma cuenta, o crear recursos con costo. IAM queda fuera de su alcance salvo en los roles del demo, así que no
puede darse más permisos ni tocar los usuarios y roles de kawsay.

**Mitigación**:

1. **Environment con aprobación obligatoria**: los roles solo se pueden asumir desde los environments `demo` y
   `operar` del repositorio (condición `sub` del OIDC), y ambos exigen que la estudiante apruebe cada ejecución.
   `lectura` usa `ReadOnlyAccess`.
2. **Solo disparo manual**: `deploy.yml` y `operar.yml` no tienen disparadores automáticos (ni push ni PR), y se
   ejecutan de a uno (`concurrency: elearning-demo`).
3. **Guardia del CLI**: `elearning.sh` rechaza (código 3) cualquier identidad que no sea `elearning-deployer` o un
   rol `elearning-github-*`, nunca usa el perfil `default` y solo opera recursos con prefijo `elearning-demo` y
   tags `Project=elearning-eis`, `Environment=demo`. Terraform fija `allowed_account_ids` y su estado solo conoce
   los recursos del demo. El acceso a Cloudflare usa un token propio limitado a DNS de la zona.
4. **Vida corta**: los roles se borran con `elearning.sh destruir` después de la sustentación.

**Cuándo revisarlo**: si el demo pasa a uso real o la cuenta deja de ser solo de estudiante, reemplazar
`PowerUserAccess` por una política con los servicios usados y condiciones por tag (`aws:ResourceTag/Project`), o
mover el demo a una cuenta propia (AWS Organizations).

## Consecuencias

El costo se controla encendiendo solo para usar. El primer arranque tarda 20–30 min, y RDS se reenciende sola a los
7 días de detenida (`estado` lo avisa). La seguridad de la cuenta compartida depende de que la estudiante revise
cada aprobación en GitHub.
