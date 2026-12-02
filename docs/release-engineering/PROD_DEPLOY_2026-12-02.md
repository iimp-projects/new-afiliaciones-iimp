# PROD Deploy — 2026-12-02

## Release

- Commit desplegado: `75eaf187bc34713c19e5672995285eb01005aff2`
- Imagen: `prod-75eaf187bc34713c19e5672995285eb01005aff2`
- Digest: `sha256:a5ab54a4a8da3479fd1a32a577962a27e49b58561d61926328d1e4634ae230ec`
- Runner: Alpine + Chromium del sistema; sin rebuild durante el deploy.
- ECR: `0 CRITICAL`, `0 HIGH`.
- Run PROD: `46935634457` — success.

## Tiempos

| Etapa | Tiempo |
|---|---:|
| Run total | 376 s |
| Prepare | 36 s |
| Deploy | 309 s |
| Terraform plan | 6 s |
| Plan scope JSON | 3 s |
| Terraform apply | 9 s |
| Instance Refresh | 267 s |
| Restore ASG max=1 | 1 s |
| Build | skipped |

## Infraestructura y runtime

- ASG: `1/1/1`
- Instancia: `i-0a73df1bac625cf75`, healthy
- Launch Template: versión `78`, imagen `prod-75eaf...`
- Target Group: healthy
- Health live/ready: `200/200`
- Worker Wallet `security4`: active, `ExecMainStatus=0`
- Wallet, Cuotas y SIE: deshabilitados

## Validación autenticada

Sesión autenticada con usuario seed de PROD:

| Flujo | Resultado |
|---|---|
| `/intranet/mi-cuenta/pagos` | 200 |
| `/intranet/asociados` | 200 |
| `GET /api/afiliaciones/asociados/export` | 200, XLSX 2.1 MB |
| `GET /api/afiliaciones/expedientes/export` | 200, XLSX 2.9 MB |
| `GET /api/afiliaciones/control-accesos/reportes/export` | 200, XLSX 6.7 KB |

Sin sesión, Directorio devuelve 307 y las exportaciones 401. No se ejecutaron escrituras ni pagos reales.

## QA

- `origin/qa` es ancestro de `origin/master`; sin commits propios pendientes.
- Sincronización por fast-forward, preservando configuración de entorno en SSM y archivos no versionados.
- Sin despliegue QA ni PROD adicional.

## Limpieza

- Rama temporal fusionada eliminada: `fix/prod-final-ci`.
- Se preservan `master`, `qa` y todo trabajo no fusionado.
