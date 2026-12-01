# Acceso administrativo a RDS de producción (pgAdmin)

> Documento de referencia para comprender, mantener, diagnosticar y recuperar el
> acceso administrativo a PostgreSQL de producción del Sistema de Afiliaciones IIMP.
>
> **Estado:** arquitectura definitiva implementada y validada a nivel TCP.

---

## 1. Resumen

El acceso administrativo a la base de datos de producción se realiza a través de un
**proxy TCP dedicado (HAProxy en modo passthrough)** expuesto a Internet mediante una
Elastic IP, y restringido por Security Group a un rango de origen determinado.

La base de datos RDS **permanece privada** (`PubliclyAccessible=false`) y su endpoint,
subredes, cifrado y credenciales **no fueron modificados**.

| Propiedad | Valor |
|---|---|
| AWS Account ID | `564914947461` |
| Región | `us-east-2` |
| VPC producción | `vpc-00879f8dd4574e2dc` |
| RDS | `afiliaciones-prod-rds` |
| Base de datos | `afiliaciones` |
| Motor | PostgreSQL 16.13 |
| RDS público | `PubliclyAccessible=false` (privado) |
| Endpoint RDS | `afiliaciones-prod-rds.ciznketdrxwh.us-east-2.rds.amazonaws.com` |
| Security Group RDS | `sg-076ad623bdfe9ee1b` |
| Proxy EC2 | `i-0d6b7654fe5e55d33` (`t3.small`) |
| Elastic IP | `3.23.231.210` |
| Puerto | `5432` |
| Security Group proxy | `sg-03e4cdc1db950fe7d` |
| Proxy | HAProxy TCP passthrough |
| Rango de origen permitido | `38.236.105.0/24` |
| TLS | De extremo a extremo entre pgAdmin y RDS |

---

## 2. Arquitectura definitiva

### 2.1 Diagrama

```mermaid
flowchart LR
    A["pgAdmin (PC administrador)"] -->|"TLS end-to-end :5432"| B["Internet"]
    B --> C["Elastic IP 3.23.231.210"]
    C --> D["Security Group proxy<br/>sg-03e4cdc1db950fe7d<br/>ingress 5432 desde 38.236.105.0/24"]
    D --> E["EC2 Proxy i-0d6b7654fe5e55d33<br/>HAProxy TCP passthrough<br/>t3.small / Amazon Linux 2023"]
    E -->|"egress 5432 -> SG RDS"| F["Security Group RDS<br/>sg-076ad623bdfe9ee1b<br/>ingress 5432 desde SG proxy"]
    F --> G["RDS afiliaciones-prod-rds<br/>PostgreSQL 16.13 (privado)"]

    H["EC2 aplicación (ASG)"] -->|"5432 directo, referencia SG"| F
```

### 2.2 Características del proxy

- **HAProxy en modo `tcp`** (passthrough): no termina TLS. El certificado que ve pgAdmin
  es el del endpoint RDS (CA `rds-ca-rsa2048-g1`).
- **No almacena credenciales**: el proxy reenvía bytes TCP; no conoce usuarios ni
  contraseñas de PostgreSQL.
- **No modifica** la aplicación Next.js, su ASG, su Launch Template ni sus conexiones.
- El acceso interno de la aplicación (`APP_SG → RDS_SG:5432`) se conserva intacto.
- Administración de la instancia únicamente por **SSM Session Manager** (sin SSH).
- `Restart=always` en systemd para HAProxy + health check contra el backend RDS.

---

## 3. Configuración de pgAdmin

| Campo | Valor |
|---|---|
| Host | `3.23.231.210` |
| Puerto | `5432` |
| Maintenance database | `afiliaciones` |
| Usuario | Cuenta PostgreSQL **individual** (no `afiliaciones_admin`) |
| SSL mode | `verify-ca` (con el bundle CA de RDS) |
| SSL alternativo | `require` (cifra sin verificar hostname) |
| SSH Tunnel | **Desactivado** |

### 3.1 Registrar una conexión nueva

1. En pgAdmin: *Object → Register → Server*.
2. Pestaña *General*: nombre descriptivo (ej. `afiliaciones-prod`).
3. Pestaña *Connection*:
   - Host: `3.23.231.210`, Puerto: `5432`.
   - Maintenance database: `afiliaciones`.
   - Username: tu cuenta individual.
4. Pestaña *SSL*: `SSL mode = verify-ca`, cargar el bundle CA de RDS
   (`rds-ca-rsa2048-g1`, descargable de AWS) o usar `require`.
5. Guardar y probar la conexión.

### 3.2 Verificación

```powershell
# 1) TCP desde el PC (debe dar TcpTestSucceeded = True)
Test-NetConnection 3.23.231.210 -Port 5432

# 2) IP pública de salida actual (debe estar dentro de 38.236.105.0/24)
(Invoke-WebRequest https://checkip.amazonaws.com -UseBasicParsing).Content.Trim()
```

> **Nota sobre SSL:** como el host al que conecta pgAdmin es la Elastic IP (no el
> endpoint RDS), `verify-full` fallaría por desajuste de hostname. Usar `verify-ca`
> (verifica la cadena contra la CA de RDS) o `require`.

---

## 4. Configuración Terraform

### 4.1 Archivos involucrados (rutas reales del repositorio)

| Archivo | Rol |
|---|---|
| `infra/terraform/modules/pgproxy/main.tf` | SG, reglas ingress/egress, IAM, EC2, EIP, alarma CloudWatch |
| `infra/terraform/modules/pgproxy/variables.tf` | Variables del módulo (incluye `allowed_cidrs`, `rds_address`) |
| `infra/terraform/modules/pgproxy/outputs.tf` | Salidas (`public_ip`, `port`, `instance_id`, …) |
| `infra/terraform/modules/pgproxy/user_data.sh.tpl` | Bootstrap HAProxy (instalación + config TCP passthrough) |
| `infra/terraform/modules/pgproxy/versions.tf` | Bloque `terraform`/`required_providers` |
| `infra/terraform/environments/prod/main.tf` | Módulo `pgproxy` + módulo `rds` |
| `infra/terraform/environments/prod/variables.tf` | `pgproxy_allowed_cidrs`, `pgproxy_instance_type` |
| `infra/terraform/environments/prod/outputs.tf` | `pgproxy_public_ip`, `pgproxy_port` |
| `infra/terraform/modules/security/main.tf` | Security Groups ALB/APP/RDS (RDS SG con `rds_from_ecs`) |
| `infra/terraform/modules/rds/outputs.tf` | `db_address` (endpoint inyectado al proxy) |

### 4.2 Recursos del módulo `pgproxy` (por nombre lógico)

| Recurso | Descripción |
|---|---|
| `aws_security_group.this` | `afiliaciones-prod-pgproxy-sg` |
| `aws_vpc_security_group_ingress_rule.pgadmin` | 5432 desde `allowed_cidrs` (hoy `38.236.105.0/24`) |
| `aws_vpc_security_group_egress_rule.to_rds` | 5432 → SG RDS (referencia por SG) |
| `aws_vpc_security_group_egress_rule.https` | 443 → `0.0.0.0/0` (dnf/actualizaciones) |
| `aws_vpc_security_group_ingress_rule.rds_from_proxy` | Regla en el SG de RDS: 5432 desde SG proxy |
| `aws_iam_role.instance` / `aws_iam_instance_profile.this` | Rol SSM (`AmazonSSMManagedInstanceCore`) |
| `aws_instance.this` | EC2 `t3.small`, subred pública, IMDSv2, EBS gp3 cifrado |
| `aws_eip.this` / `aws_eip_association.this` | Elastic IP estable |
| `aws_cloudwatch_metric_alarm.status_check_failed` | Alarma `afiliaciones-prod-pgproxy-status` |

### 4.3 Configuración HAProxy (generada por `user_data.sh.tpl`)

```text
global
    log stdout format raw local0 info
    maxconn 4096
    user haproxy
    group haproxy
    daemon

defaults
    mode tcp
    log global
    option tcplog
    timeout connect 10s
    timeout client 1h
    timeout server 1h

frontend pg_front
    bind *:5432
    default_backend pg_back

backend pg_back
    server pg1 <ENDPOINT_RDS>:5432 check inter 10s fall 3 rise 2
```

El endpoint RDS se inyecta desde `module.rds.db_address` vía `templatefile`. La regla
de systemd `Restart=always` se aplica mediante drop-in.

### 4.4 Plan y apply controlados

```powershell
cd infra/terraform/environments/prod

# Validación previa (sin mutar)
terraform fmt -recursive
terraform validate

# Plan de revisión (sin mutar)
terraform plan -no-color -out=pgproxy.tfplan

# Aplicar SOLO el plan guardado (en ventana autorizada)
terraform apply pgproxy.tfplan
```

**Validaciones posteriores al apply:** ver sección 9 (Operación y mantenimiento).

---

## 5. IP dinámica y pool NAT

### 5.1 Causa raíz

La IP pública del cliente cambia **frecuentemente** dentro de `38.236.105.0/24`.
Las reglas `/32` dejaban de coincidir en minutos y producían
`connection timeout expired`.

### 5.2 Direcciones observadas (ejemplos históricos, NO IPs fijas)

`38.236.105.82`, `.150`, `.209`, `.203`, `.254`, `.38`, `.251` — todas dentro del
mismo `/24`, confirmando la rotación dentro del pool del proveedor.

### 5.3 Configuración actual

Se autoriza **`38.236.105.0/24`** exclusivamente en el Security Group del proxy
(`sg-03e4cdc1db950fe7d`), gestionado por Terraform mediante
`pgproxy_allowed_cidrs`.

> ⚠️ **Advertencia de seguridad:** `38.236.105.0/24` contiene **256 direcciones IPv4**
> y puede incluir **otros clientes del mismo proveedor**. **No** equivale a permitir
> una única computadora. El acceso real sigue protegido por **autenticación
> PostgreSQL + TLS** (defensa en profundidad).

### 5.4 Modificar el rango permitido

Editar `infra/terraform/environments/prod/variables.tf`:

```hcl
variable "pgproxy_allowed_cidrs" {
  default = ["38.236.105.0/24"]   # cambiar por la IP fija /32 o el nuevo pool
}
```

Luego `terraform plan` y `terraform apply`. Si se obtiene una IP fija, preferir un
`/32` y eliminar el `/24`.

---

## 6. Historial de problemas y soluciones (cronológico)

| # | Situación | Resultado |
|---|---|---|
| 1 | RDS originalmente privado (`PubliclyAccessible=false`, subredes privadas) | Punto de partida |
| 2 | Intento de hacer RDS público cambiando el DB Subnet Group | **Fallido** |
| 3 | Error `InvalidParameterValue: Some of the subnets to be deleted are currently in use` | No se puede quitar la subred en uso |
| 4 | Intento de mover a subnet group público vía `db_subnet_group_name` | **Fallido** |
| 5 | Error `InvalidVPCNetworkStateFault: ... same VPC` | Solo se permite cambiar subnet group entre VPC distintas |
| 6 | Confirmación: RDS **no fue reemplazado** (siempre `available`, endpoint intacto) | Sin pérdida de datos |
| 7 | Implementación del proxy EC2 con HAProxy (TCP passthrough) | Arquitectura definitiva |
| 8 | Bootstrap con OOM en `t3.nano` (`dnf install haproxy` murió por falta de memoria) | Migrado a `t3.small` |
| 9 | Timeouts por rotación de IP pública | Causa raíz del problema |
| 10 | Implementación inicial de reglas `/32` + script automático | No bastó (rotación < minutos) |
| 11 | Cambio autorizado a `38.236.105.0/24` | Solución definitiva |
| 12 | Validación `TcpTestSucceeded = True` | Conectividad TCP confirmada |
| 13 | Log HAProxy muestra reenvío `pg_front → pg_back/pg1` | Tráfico confirmado hacia RDS |

> Los puntos 2–5 son **intentos fallidos descartados**. La arquitectura definitiva es
> el proxy (puntos 7 en adelante).

---

## 7. Troubleshooting

| Síntoma | Causa probable | Diagnóstico / comando |
|---|---|---|
| `connection timeout expired` | IP fuera del rango autorizado, o HAProxy caído | `Test-NetConnection 3.23.231.210 -Port 5432`; verificar `checkip.amazonaws.com` dentro de `38.236.105.0/24` |
| `TcpTestSucceeded=False` | SG sin la IP, o instancia caída | `aws ec2 describe-security-group-rules --filter "Name=group-id,Values=sg-03e4cdc1db950fe7d"` |
| `password authentication failed` | Credenciales incorrectas (no es el proxy) | Verificar cuenta individual; no usar `afiliaciones_admin` |
| Error de certificado SSL | `sslmode` incorrecto | Usar `verify-ca` (no `verify-full`) con CA de RDS |
| HAProxy detenido | Servicio caído | SSM: `systemctl is-active haproxy` |
| EC2 sin conectividad | Status checks fallidos | `aws ec2 describe-instance-status --instance-ids i-0d6b7654fe5e55d33` |
| Cambio de Elastic IP | EIP desasociada | `aws ec2 describe-addresses --public-ips 3.23.231.210` |
| RDS no disponible | RDS en otro estado | `aws rds describe-db-instances --db-instance-identifier afiliaciones-prod-rds` |
| Security Group incorrecto | Regla ausente | `aws ec2 describe-security-group-rules --filter "Name=group-id,Values=sg-03e4cdc1db950fe7d"` |

### 7.1 Comandos SSM (diagnóstico dentro del proxy)

```powershell
# Enviar un comando de diagnóstico vía SSM
aws ssm send-command --instance-ids i-0d6b7654fe5e55d33 `
  --document-name "AWS-RunShellScript" `
  --parameters '{"commands":["systemctl is-active haproxy; ss -tln | grep 5432"]}'
```

```bash
# Dentro de la instancia (vía SSM Session Manager)
systemctl is-active haproxy
ss -tln | grep 5432
journalctl -u haproxy --no-pager -n 50
timeout 5 bash -c 'cat < /dev/null > /dev/tcp/afiliaciones-prod-rds.ciznketdrxwh.us-east-2.rds.amazonaws.com/5432' && echo RDS_REACHABLE || echo RDS_UNREACHABLE
```

---

## 8. Seguridad y credenciales

> **No** se incluyen contraseñas, access keys, tokens, `DATABASE_URL` completo ni
> valores SecureString en este documento. Solo se registran las **rutas**.

### 8.1 Dónde viven los secretos

| Secreto | Ubicación | Acceso autorizado |
|---|---|---|
| Contraseña maestra RDS | Secrets Manager (ARN en output `rds_master_secret_arn`) | `aws secretsmanager get-secret-value` |
| `DATABASE_URL` | SSM SecureString `/afiliaciones/prod/database-url` | `aws ssm get-parameter --with-decryption` |
| Credenciales del perfil `pgadmin-ip` | `~/.aws/credentials` (perfil `pgadmin-ip`) | Local, no versionado |

### 8.2 Usuario IAM y scripts (mecanismo `/32` — ya no necesario)

| Elemento | Valor |
|---|---|
| Usuario IAM | `pgadmin-ip-updater` |
| Política inline | `PgAdminIpUpdater` (solo `Authorize/RevokeSecurityGroupIngress` sobre `sg-03e4cdc1db950fe7d`) |
| Script | `infra/scripts/Update-PgAdminIp.ps1` |
| Registro de tarea | `infra/scripts/Register-PgAdminIpTask.ps1` |

El mecanismo de actualización `/32` **ya no es necesario** con el `/24`. Se recomienda,
previa revisión de dependencias, **retirar la access key** del usuario
`pgadmin-ip-updater` (o el usuario completo) y **no registrar** la tarea programada.

### 8.3 Recomendaciones

- Usar **cuentas individuales** de PostgreSQL con permisos mínimos (no el usuario maestro).
- Rotar credenciales periódicamente.
- Mantener el acceso restringido al pool del proveedor; migrar a `/32` ante IP fija.

---

## 9. Operación y mantenimiento

### 9.1 Comprobar HAProxy

```bash
systemctl is-active haproxy      # debe devolver "active"
ss -tln | grep 5432              # debe listar 0.0.0.0:5432
```

### 9.2 Comprobar la Elastic IP

```powershell
aws ec2 describe-addresses --public-ips 3.23.231.210
# AssociationId debe apuntar a i-0d6b7654fe5e55d33
```

### 9.3 Conectividad proxy → RDS

```bash
timeout 5 bash -c 'cat < /dev/null > /dev/tcp/afiliaciones-prod-rds.ciznketdrxwh.us-east-2.rds.amazonaws.com/5432' && echo RDS_REACHABLE || echo RDS_UNREACHABLE
```

### 9.4 Logs y alarmas

```bash
journalctl -u haproxy --no-pager -n 50          # logs de conexión (sin payload)
```

```powershell
aws cloudwatch describe-alarms --alarm-names afiliaciones-prod-pgproxy-status
```

### 9.5 Reiniciar únicamente HAProxy

```bash
systemctl restart haproxy
```

### 9.6 Reemplazar la EC2 proxy

```powershell
cd infra/terraform/environments/prod
terraform taint 'module.pgproxy.aws_instance.this'
terraform plan -no-color      # revisar
terraform apply               # recrea la instancia; el user_data reinstala HAProxy
```

La Elastic IP se reasocia automáticamente (no cambia). RDS no se ve afectado.

### 9.7 Actualizar la configuración Terraform

```powershell
cd infra/terraform/environments/prod
terraform fmt -recursive
terraform validate
terraform plan -no-color -out=pgproxy.tfplan
terraform apply pgproxy.tfplan
```

### 9.8 Restaurar el acceso administrativo sin modificar RDS

El proxy es independiente de RDS: si falla, se recrea la EC2 (9.6) o se revisa el SG.
RDS nunca se toca (privado, endpoint y credenciales intactos).

### 9.9 Costos estimados (referenciales, no garantizados)

| Componente | Estimación |
|---|---|
| EC2 `t3.small` | ~USD 0.0208/hora (~USD 15/mes) |
| Elastic IP | Sin costo adicional mientras esté asociada a una instancia en ejecución |
| EBS gp3 8 GB | ~USD 0.64/mes |

Los valores son aproximados y pueden variar según tarifa vigente y uso.

---

## 10. Validación y entrega

### 10.1 Pruebas confirmadas (esta sesión, lectura/verificación únicamente)

| Prueba | Resultado |
|---|---|
| RDS privado y disponible | `available`, `PubliclyAccessible=false`, endpoint intacto |
| Elastic IP asociada | `3.23.231.210` → `i-0d6b7654fe5e55d33` |
| HAProxy activo y escuchando | `active`, `0.0.0.0:5432` |
| Sin firewall de SO bloqueando | `firewalld`/`nft` inactivos |
| Proxy → RDS | `RDS_REACHABLE` |
| TCP desde el PC | `TcpTestSucceeded = True` |
| Tráfico reenviado | Log HAProxy `pg_front → pg_back/pg1` |
| Terraform sin drift | `No changes` |

### 10.2 Pruebas pendientes

- **Autenticación PostgreSQL real desde pgAdmin** (solo se confirmó TCP; no hay
  evidencia de una conexión PostgreSQL autenticada exitosa).
- Verificación del certificado TLS `verify-ca` desde el cliente pgAdmin.

---

## Anexo — Identificadores verificados

| Recurso | Identificador |
|---|---|
| VPC | `vpc-00879f8dd4574e2dc` |
| Subred pública del proxy | `subnet-08cadccdbbd0b98a1` |
| RDS | `afiliaciones-prod-rds` (`db-UC5R6IDMGDDHIJSXT3VGMKP43M`) |
| SG RDS | `sg-076ad623bdfe9ee1b` |
| EC2 proxy | `i-0d6b7654fe5e55d33` |
| ENI proxy | `eni-02ba5de1a6beb7474` |
| SG proxy | `sg-03e4cdc1db950fe7d` |
| Elastic IP | `3.23.231.210` (`eipalloc-0bccbf4e12ca5db3e`) |
| Regla ingress /24 | `sgr-0beb995b998ce4306` |
| CA RDS | `rds-ca-rsa2048-g1` |
