# 01 — Validación del contrato de integración V2 (FASE 01)

| Campo | Valor |
|---|---|
| Fecha | 2026-12-10 |
| Fuente validada | API institucional viva (solo lectura) |
| Pruebas | `https://secure2.iimp.org:8443/servicio-eventos-pruebas/api` |
| Producción | `https://secure2.iimp.org:8443/servicio-eventos/api` |
| Resultado | Contrato V2 validado empíricamente; baseline de extracción fijado en PRODUCCIÓN |

## 1. Nota de trazabilidad del documento de contrato

El archivo `API-CUOTAS-MASIVA-INTEGRACION.md` **no se encontró** en el repositorio ni en el proyecto SIE
(`sistema-eventos`). La implementación local del backend SIE solo declaraba el endpoint por `SocCod`
(`IntegracionCuotasFinancierasV2Resource` + DTOs `CuotaFinancieraV2Response`,
`EstadoFinancieroV2Response`, `ServicioContableV2Response`), que coinciden campo a campo con la lista
del requerimiento.

Se validó el contrato directamente contra la **API viva** y contra los DTO Java existentes. La API viva
respondió 200 en ambos ambientes (pruebas y producción) para el endpoint masivo, con respuestas
equivalentes. Se documenta esta discrepancia: **el contrato oficial no estaba disponible como archivo**;
el contrato fue reconstruido desde la API viva + DTOs + especificación del requerimiento.

## 2. Endpoints verificados

| Operación | Ruta | Resultado |
|---|---|---|
| Login | `POST /auth/login` `{usuario, clave}` → `{token, expiraEnSegundos:1800}` | 200 |
| Masivo V2 | `GET /integraciones/afi/v2/cuotas-socios/cuotas?limit=1000[&cursor=...]` | 200 |
| Individual V2 | `GET /integraciones/afi/v2/cuotas-socios/asociados/{socCod}/estado` | 200 |
| Individual V1 | `GET /integraciones/afi/cuotas-socios/asociados/{socCod}/estado` | 404 (no se usa) |

## 3. Envelope validado

```json
{
  "status": true,
  "sistemaOrigen": "SIE",
  "versionContrato": "v2",
  "fechaConsulta": "2026-12-10T16:45:50Z",
  "paginacion": { "limite": 1000, "devueltos": 1000, "hayMas": true, "siguienteCursor": "<opaco>" },
  "cuotas": [ { "...": "..." } ]
}
```

Reglas implementadas y comprobadas en cada página:

- `status === true`, `sistemaOrigen === "SIE"`, `versionContrato === "v2"`.
- `paginacion.devueltos === cuotas.length` y `<= limit`.
- `hayMas=true` ⇒ `siguienteCursor` no vacío, no repetido.
- `hayMas=false` ⇒ `siguienteCursor === null` (fin de extracción).
- Cursor tratado como **opaco** (no se reconstruye). Su forma decodificó como `v1|orgCod|socCod|socPagIte`
  y se verificó que corresponde a la última clave de la página (control de orden), sin usarse para construir URLs.
- Detección de cursor repetido, página duplicada (hash de claves) y clave de origen duplicada.

## 4. Campos por obligación (todos capturados)

Identidad: `orgCod, socCod, socPagIte, tipoLineaOriginal, numeroCuotaFuncional, estadoAsociado, codigoPersona`.
Financiero: `importeOriginal, importeAbonado, saldoPendiente, monedaOriginal, monedaNormalizada, estadoFinanciero`.
Periodos/fechas: `anio, periodoInicio, periodoFin, periodoInicioOriginal, periodoFinOriginal, fechaEmision, fechaEmisionOriginal`.
Contable: `estadoContable, documentoTipo, documentoSerie, documentoNumero, documentoFecha, documentoFechaOriginal, fechaPago, fechaPagoOriginal, estadoLegacy`.
Calidad: `saldoConsistente, periodoValido, importesConocidos, clasificacionDatosDesconocidos, indicadoresCalidadFinanciera, referenciasServiciosContables`.

Se almacenó además la **respuesta original completa** por página (`raw-pages/page-NNNNN.json`) y por registro
(`staging.jsonl`), sin pérdida de información, en `.tmp` (no versionado).

## 5. Autenticación y límite de tasa

- Token Bearer con vigencia 1,800 s; renovación automática (margen 60 s) y reintento exacto de la página ante 401.
- Ritmo controlado a ~1,100 ms entre solicitudes (≈54 req/min, margen bajo el máximo de 60/min).
- Manejo: 400 (detener), 401 (renovar y repetir), 403 (detener), 429 (respetar `Retry-After`), 5xx (reintentos con backoff + jitter).

## 6. Conclusión

Contrato V2 validado y apto para extracción masiva. Única salvedad: el archivo formal del contrato no estaba
presente; el contrato operativo se fijó a partir de la API viva y los DTOs del SIE, verificados contra el
requerimiento campo a campo.
