# Aceptación de Excepción de Seguridad — Acceso público directo a RDS PROD

> **ESTADO: AUTORIZADA por el responsable técnico (operador del cambio) — 2026-10-11.**
> No se registran aprobaciones formales de terceros (seguridad/auditoría) que no hayan sido emitidas.

## Identificación

| Campo | Valor |
|---|---|
| Sistema | Afiliaciones IIMP PROD |
| Recurso | RDS `afiliaciones-prod-rds` (PostgreSQL 16.13, Single-AZ, us-east-2) |
| VPC | vpc-00879f8dd4574e2dc |
| Security Group RDS | sg-076ad623bdfe9ee1b |
| IP autorizada | 38.236.105.82/32 (única) |
| Fecha | 2026-10-11 |
| Snapshot pre-cambio | afiliaciones-prod-pre-acceso-publico-20261011 (available, cifrado) |

## Descripción de la excepción

Se habilita `publicly_accessible = true` en la instancia RDS de producción y se
mueve su DB Subnet Group a las dos subredes públicas de la VPC
(`subnet-08cadccdbbd0b98a1`, `subnet-0d499104fd97184cc`), agregando una regla de
ingreso TCP/5432 restringida **exclusivamente** a `38.236.105.82/32`.

Esto **contradice** la política vigente documentada en:
- `docs/ARQUITECTURA_PRODUCCION.md` (RDS en subredes privadas; "5432 → 0.0.0.0/0 PROHIBIDO").
- `docs/security/PROD_OS_VULNERABILITY_RISK_ACCEPTANCE.md` (control compensatorio `publicly_accessible=false`).

## Alcance estricto

- Solo la IP `38.236.105.82/32` puede alcanzar el puerto 5432 desde Internet. **Nunca `0.0.0.0/0`.**
- La regla de ingreso existente `ECS/APP → RDS:5432` (referencia por SG) se conserva intacta.
- Las subredes privadas originales y sus route tables **no se modifican**; solo dejan de estar en el DB Subnet Group.

## Controles obligatorios de la excepción

1. **TLS obligatorio:** toda conexión pgAdmin debe usar `sslmode=require` (mínimo) o `verify-full`.
   - Nota: el servidor no fuerza SSL (`rds.force_ssl`) hoy; se registra como acción de
     seguimiento habilitar `rds.force_ssl=1` en el parameter group (requiere cambio y reboot aparte).
2. **Credenciales individuales:** prohibido conectar con el usuario maestro
   (`afiliaciones_admin`). Se usarán roles/passwords individuales de bajo privilegio.
3. **Sin credenciales en logs ni commits.** La contraseña maestra permanece en Secrets Manager.
4. **Monitoreo:** revisar `DatabaseConnections` y el CloudWatch Alarm `afiliaciones-prod-rds-connections`.
5. **Reversión preparada:** snapshot `afiliaciones-prod-pre-acceso-publico-20261011` + reversión de Terraform (ver abajo).

## Justificación

- Necesidad operativa de administración directa vía pgAdmin **sin VPN ni túneles** (requisito aprobado).
- La exposición queda acotada a una IP única y a un único puerto, con TLS y credenciales individuales.
- Riesgo residual asumido temporalmente; re-evaluar ante cambio de requisito o de política de red.

## Downtime reconocido

- El cambio del DB Subnet Group en una instancia **Single-AZ** mueve la ENI y **produce un downtime breve**.
- `publicly_accessible` por sí solo no produce downtime; la regla SG tampoco.
- El hostname del endpoint no cambia; la IP privada sí puede cambiar (las conexiones activas se cortan).

## Reversión

1. `rds_public_allowed_cidrs = []` (o `publicly_accessible = false`).
2. `db_subnet_ids` → `module.network.private_db_subnet_ids`.
3. `terraform apply` (elimina la regla SG y revierte subnet group + `publicly_accessible`).
4. Última instancia: restauración del snapshot `afiliaciones-prod-pre-acceso-publico-20261011`
   (reemplaza la instancia y cambia la IP del endpoint; no es operación transparente).

## Aprobaciones

| Rol | Estado | Fecha | Nota |
|---|---|---|---|
| Responsable técnico (operador del cambio) | Autorizada | 2026-10-11 | Autorización del cambio técnico y de su alcance estricto. |
| Aprobación formal de seguridad/auditoría | No emitida | — | No se atribuye; queda registrada como pendiente si el proceso la exige. |
