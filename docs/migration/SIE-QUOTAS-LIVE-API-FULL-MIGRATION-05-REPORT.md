# SIE-QUOTAS-LIVE-API-FULL-MIGRATION-05 — PREVIEW con la API institucional viva

| | |
|---|---|
| Fecha | 2026-12-07 |
| Fase | PREVIEW con API institucional de **PRODUCCIÓN** (solo lectura) |
| Fuente | `https://secure2.iimp.org:8443/servicio-eventos/api` |
| Destino | PostgreSQL LOCAL `local_bd_afiliaciones` (comparación, sin escrituras) |
| APPLY | **No ejecutado** |
| Dictamen | **`LIVE-API-MIGRATION-PARTIAL`** |

> Cambio de estrategia aplicado: se descarta el snapshot SQL Server LOCAL (2026-05-25) como fuente financiera. La fuente utilizada es la API institucional viva de PRODUCCIÓN. No se escribió en SIE/QA/PRODUCCIÓN ni en PostgreSQL.

---

## 1. Resumen ejecutivo

- La API que Afiliaciones usa realmente para cuotas es la **API de Asociados**:
  - `POST /auth/login`
  - `POST /ventas/asociados/lista` (padrón)
  - `GET /asociados/estado?tipo_documento&num_documento` (**historial completo** de la persona).
- Los endpoints por `SocCod` (`/integraciones/afi/...` v1 y v2) **no existen en PROD (HTTP 404)**; fueron desarrollados y desplegados solo en LOCAL.
- La fuente viva **sí está actualizada**: devuelve cuotas 2026 y 2027 y pagos posteriores al 25/05/2026 (muestra: pagos hasta **2026-08-27**), y coincide exactamente con el espejo local en los casos dirigidos.
- PREVIEW completo sobre **11.242 documentos**: **87.362 cuotas vivas** recuperadas, **10.808 documentos con cuotas**, **429 documentos con error** (423 HTTP 404, 5 documento inválido, 1 transporte), 4 “No es asociado” y 1 sin cuotas.
- Clasificación: **7.651 MATCH**, **79.089 ENRICH_IDENTITY**, **322 INSERT_REQUIRED**, **33 UPDATE_REQUIRED**, **36 SAFE_REATTRIBUTION**, **225 FINANCIAL_CONFLICT**, **6 UNLINKED**, **86 REQUIRES_REVIEW**, **429 SOURCE_ERROR**.
- **Limitación esencial:** la API viva **no expone** `OrgCod`, `SocCod`, `SocPagIte`, `importeAbonado`, `saldoPendiente` ni `estadoFinanciero`. Tampoco existe un endpoint por `SocCod` en PROD. Por eso **no es posible completar la migración financiera e identitaria total usando exclusivamente esta API**.
- Se propone una solución concreta: desplegar en PROD/QA el contrato v2 de solo lectura ya construido en LOCAL (por `SocCod`, con campos financieros) o autorizar una lectura de la base SIE **de producción** (no el snapshot LOCAL).

---

## 2. API institucional identificada

### 2.1 Trazabilidad en Afiliaciones

| Componente | Uso |
|---|---|
| `AssociatesApiClient` | Login, `POST /ventas/asociados/lista`, `GET /asociados/estado`, v1/v2 por SocCod |
| `QuotaSieClient` | Envuelve `GET /asociados/estado` (documento) y, si existe, el endpoint por SocCod |
| `QuotaCodeUniverseService` | Enumeración por código con la lista de asociados |
| Directorio de Asociados / Membresía y Pagos | Consulta de cuotas vía el contrato de `/asociados/estado` |

### 2.2 Endpoints reales (PRODUCCIÓN)

| Operación | Método y ruta | Estado |
|---|---|---|
| Login | `POST /auth/login` `{usuario, clave}` → `{token, expiraEnSegundos}` | OK |
| Padrón | `POST /ventas/asociados/lista` `{Pagina, TamanioPagina}` | OK |
| Historial de cuotas | `GET /asociados/estado?tipo_documento={1\|4\|7}&num_documento={doc}` | **OK — fuente operativa** |
| Cuotas por SocCod v1 | `GET /integraciones/afi/cuotas-socios/asociados/{socCod}/estado` | **404 en PROD** |
| Cuotas por SocCod v2 | `GET /integraciones/afi/v2/cuotas-socios/asociados/{socCod}/estado` | **404 en PROD** |

Autenticación: Bearer token (30 min). La cuenta técnica existente funciona en PROD y QA (solo lectura; no se exponen credenciales).

### 2.3 Contrato de `/asociados/estado`

Devuelve, para el documento consultado, el historial de **Inscripción + Cuotas** de la persona resuelta a un `SocCod`:

```json
{
  "status": true,
  "cuotas": [
    { "concepto": "INSCRIPCION", "numero": null, "monto": 150.00, "moneda": "S/", "anno": 2022,
      "tipo": "Activo", "estadoContable": "Facturado", "fechaPago": "2022-01-05",
      "fechaInicio": "2022-01-05", "fechaFin": "2023-01-04", "docGSer": "F009", "docGNro": "3298" },
    { "concepto": "CUOTA", "numero": 1, "monto": 150.00, "moneda": "S/", "anno": 2023,
      "tipo": "Activo", "estadoContable": "Pendiente", "fechaPago": "",
      "fechaInicio": "", "fechaFin": "", "docGSer": "", "docGNro": "" }
  ]
}
```

**Campos disponibles:** `concepto`, `numero`, `monto`, `moneda`, `anno`, `tipo`, `estadoContable`, `fechaPago`, `fechaInicio`, `fechaFin`, `docGSer`, `docGNro`.

**Campos ausentes para una migración completa:** `OrgCod`, `SocCod`, `SocPagIte`, `importeAbonado`, `saldoPendiente`, `estadoFinanciero`, fecha/tipo del documento, período cuando está `Pendiente`, referencias de servicio, y consulta por `SocCod`.

---

## 3. Validación con datos reales y actualizados

Muestra dirigida en **PRODUCCIÓN** (7 casos; documento enmascarado):

| Caso | Código | Año máx. | Cuotas vivas | Cuotas locales | Coincidencias | Pagos recientes |
|---|---|---|---:|---:|---:|---|
| Cuota 2026 pagada | 02968 | 2027 | 18 | 18 | 18 | 2026-01-19 |
| Cuota 2027 | 02968 | 2027 | 18 | 18 | 18 | 2026-01-19 |
| Cuota 2026 pendiente | 00701 | 2026 | 33 | 33 | 33 | 2024-01-15 |
| Persona multi-código | 01085 | 2027 | 16 | 16 | 16 | 2026-04-23 |
| PEN + USD | 01918 | 2027 | 24 | 24 | 24 | **2026-08-27** |
| Sin cuota local (outlier U) | 05523 | — | 0 | 0 | 0 | — |
| Persona reciente | 99990004 | — | error de documento inválido (dato de prueba) | — | — | — |

Conclusión: la API devuelve información **posterior al 25/05/2026** y coincide con el espejo local en los casos válidos. No es una copia antigua del SIE. Los endpoints v1/v2 por `SocCod` no están disponibles en PROD.

---

## 4. Padrón completo y cobertura

| Métrica | Valor |
|---|---:|
| Códigos en la API viva | **11.829** |
| Documentos únicos | **11.242** |
| Documentos vinculados a persona local | 11.234 |
| Documentos sin persona local | 8 |
| Personas con múltiples códigos | 283 |
| Documentos procesados en el PREVIEW | 11.242 |
| Documentos con cuotas | 10.808 |
| Cuotas vivas recuperadas | **87.362** |
| Documentos con error (no son “sin cuotas”) | **429** |
| “No es asociado” | 4 |
| Sin cuotas (válido) | 1 |

**Errores (429):** 423 `HTTP 404` de `/asociados/estado` (documento no resuelto por el servicio de personas), 5 “tipo/número de documento inválidos” y 1 error de transporte. No se contabilizan como asociados sin cuotas; su historial es **desconocido** en esta corrida.

---

## 5. Manifiesto vivo (clasificación)

| Categoría | Obligaciones | Lectura |
|---|---:|---|
| `MATCH` | 7.651 | Local y vivo coinciden en los campos disponibles. |
| `ENRICH_IDENTITY` | **79.089** | La obligación existe en la API viva con la misma identidad natural; `SocPagIte` **no** se puede confirmar. |
| `INSERT_REQUIRED` | **322** | Cuota viva que no existe localmente. |
| `UPDATE_REQUIRED` | 33 | Diferencias de importe/moneda/estado contable. |
| `SAFE_REATTRIBUTION` | 36 | Fila local sin código, emparejada naturalmente; código propuesto solo si la persona tiene un único código. |
| `FINANCIAL_CONFLICT` | 225 | Local marca `PAGADA` y la fuente viva indica `Pendiente`. No sobrescribir. |
| `UNLINKED_ASSOCIATE` | 6 | Cuotas vivas de documentos sin persona local. |
| `REQUIRES_REVIEW` | 86 | Filas locales que no aparecen en el historial del código resuelto (códigos históricos). |
| `SOURCE_ERROR` | 429 | Documentos con error de consulta (no “sin cuotas”). |

Importes vivos: **US$ 953.046,36** y **S/ 6.651.494,00**. Estados: Facturado 37.956; Pendiente 49.406; años 2026: 6.548 y 2027: 1.022 (incluye también 4 años inválidos: 0 y 202).

`legacyKey`: **79.089** confirmados por identidad natural, **32** no confirmados y **~2.750** no evaluados por cobertura. Ninguno se considera verificado en `SocPagIte`.

---

## 6. Revalidación de las operaciones de la fase 04

- No se eliminó ni recreó ninguna obligación.
- De los **81.871** `legacyKey` (402 previos + 81.469 aplicados en fase 04):
  - **79.089** quedaron **confirmados por identidad natural** contra la API viva (misma persona/documento, concepto, año, número, importe, moneda y estado contable cuando aplica).
  - **32** no aparecen en el historial del código resuelto (p. ej., las 32 cuotas históricas del código `00034`); quedan en revisión.
  - **~2.750** no fueron evaluados porque su documento/código no quedó cubierto por la resolución de `/asociados/estado`.
- `SocCod`/`SocPagIte` **no son verificables** desde esta API; los `legacyKey` de fase 04 siguen siendo identidades derivadas del snapshot, confirmadas naturalmente pero no institucionalmente en su identificador original.
- Los 225 `FINANCIAL_CONFLICT` afectan obligaciones locales marcadas pagadas; **no se modificaron**.

---

## 7. Conciliación financiera y protección de datos

- **PEN y USD separados**; importes con 4 decimales; `NULL` **no** se interpreta como cero.
- La API viva **no devuelve importe abonado ni saldo pendiente**; por tanto no se puede conciliar el saldo financiero real desde esta fuente.
- Los 225 conflictos financieros (local pagado vs vivo pendiente) **no se sobrescriben**.
- Los 33 `UPDATE_REQUIRED` y 36 `SAFE_REATTRIBUTION` quedan como candidatos; no se aplican.
- Los 322 `INSERT_REQUIRED` podrían insertarse con la identidad natural V1 (hash de documento + concepto + año + número), pero **sin `SocPagIte`, sin `legacyKey` y sin montos pagados/saldo**; se dejan preparados, no ejecutados.

---

## 8. Respuestas directas

1. **¿Qué API institucional utiliza Afiliaciones para cuotas reales?** La API de Asociados (`/auth/login`, `/ventas/asociados/lista`, `/asociados/estado`). Los endpoints v1/v2 por `SocCod` no están en PROD.
2. **¿Endpoint exacto?** `GET https://secure2.iimp.org:8443/servicio-eventos/api/asociados/estado?tipo_documento={1|4|7}&num_documento={doc}`.
3. **¿Qué información devuelve?** Historial de Inscripción + Cuotas con `concepto`, `numero`, `monto`, `moneda`, `anno`, `tipo`, `estadoContable`, `fechaPago`, `fechaInicio/Fin`, `docGSer`, `docGNro`.
4. **¿Está actualizada?** **Sí** — incluye 2026/2027 y pagos hasta 2026-08-27; no es el snapshot 2026-05-25.
5. **¿Devuelve el historial completo?** **Del `SocCod` resuelto por documento, sí.** No devuelve los demás códigos históricos de una persona multi-código (p. ej., `00034` no aparece al resolver por documento).
6. **¿Cuántos códigos se pueden consultar?** Padrón: **11.829 códigos / 11.242 documentos**. Consulta de cuotas: 11.242 documentos (una persona resuelta por documento).
7. **¿Cuántas cuotas reales existen?** **87.362 recuperadas** en 10.808 documentos. **No es un total exacto**: 429 documentos tienen error y los códigos históricos no resueltos no se pueden consultar por `SocCod` en PROD.
8. **¿Cuántas están correctamente almacenadas?** **86.776** coinciden por identidad natural (7.651 `MATCH` + 79.089 `ENRICH_IDENTITY` + 36 `SAFE`), aunque solo 7.651 coinciden con todos los campos disponibles; los `legacyKey` no se confirman en `SocPagIte`.
9. **¿Cuántas faltan insertar?** **322** confirmadas por la API viva, más las desconocidas de los 429 documentos con error y de los códigos históricos no consultables.
10. **¿Cuántas deben actualizarse?** **33** por campos + **225** conflictos financieros = **258** requieren revisión.
11. **¿Cuántas requieren reparación de identidad?** **0** confirmadas por la API (no expone `SocCod`/`SocPagIte`); **36** reatribuciones candidatas, **32** `legacyKey` no confirmados y **86** locales sin fuente viva.
12. **¿Qué conflictos existen?** 225 financieros, 33 de campos, 429 documentos con error, 86 locales sin fuente, 6 unlinked, 4 “no asociado”, 32 `legacyKey` no confirmados.
13. **¿Qué componentes reutilizar?** `AssociatesApiClient` (documento), `QuotaSieClient` (documento + reintentos), `QuotaCodeUniverseService` (padrón), `QuotaNormalizer`/`QuotaIdentityResolver` (identidad natural), `QuotaFinancialPlanner`, `PrismaQuotaRepository`, checkpoints y auditoría. El cliente v2 por `SocCod` **no es reutilizable en PROD** (404).
14. **¿Podemos migrar completamente con solo esta API?** **No.** Faltan identificadores originales, importes pagados/saldo, cobertura de códigos históricos y endpoint por `SocCod`; además 429 documentos no son resolubles. Se puede hacer una migración **parcial** del historial del código resuelto.

---

## 9. Solución concreta para completar la migración

1. **Recomendado — desplegar el contrato v2 de solo lectura en PROD/QA** (el ya construido y probado en LOCAL):
   `GET /integraciones/afi/v2/cuotas-socios/asociados/{socCod}/estado`, con `OrgCod`, `SocCod`, `SocPagIte`, `importeOriginal`, `importeAbonado`, `saldoPendiente`, `moneda`, `estadoFinanciero`, documento, período y referencias. Requiere autorización institucional para el despliegue y la cuenta técnica.
2. **Alternativa — autorizar lectura de la base SIE de PRODUCCIÓN** (`AMSOC30`/`ATESR10`/`AMSOC10`) para enumerar todos los `SocCod` y los campos financieros. No es el snapshot LOCAL; es la fuente viva. Solo lectura.
3. **Alternativa mínima — extender `/asociados/estado`** para aceptar `soc_cod` y devolver todos los códigos históricos y los campos financieros.
4. Mientras no exista (1), (2) o (3), usar la API viva solo para:
   - reconciliar la identidad natural del código resuelto,
   - detectar inserciones/actualizaciones del código resuelto,
   - dejar en manifiesto los 429 documentos, 86 locales sin fuente, 32 `legacyKey` no confirmados, 36 reatribuciones y 6 unlinked.

---

## 10. Estado y restricciones

- **No se ejecutó APPLY.** No se insertaron, actualizaron ni eliminaron cuotas.
- No se modificaron personas, códigos, tarifas, pagos ni esquema.
- No se usó SQL Server LOCAL como fuente; no se restauraron backups.
- No se consultó QA/PRODUCCIÓN para escritura; solo lectura PROD.
- No se exponen credenciales ni documentos crudos en las evidencias.

---

## 11. Dictamen

**`LIVE-API-MIGRATION-PARTIAL`**

La API institucional viva de PRODUCCIÓN fue identificada y validada: devuelve datos actualizados (2026/2027 y pagos hasta agosto 2026) y permitió recuperar **87.362 cuotas** de **10.808 documentos**, reconciliando **79.089 identidades** por clave natural.

No se emite `READY` porque la API **no entrega** los identificadores originales (`OrgCod/SocCod/SocPagIte`), ni `importeAbonado`/`saldoPendiente`/`estadoFinanciero`, ni un endpoint por `SocCod` en PROD; además **429 documentos** quedaron sin resolver y los códigos históricos multi-código no son consultables individualmente. Con esta API sola se puede avanzar en una migración **parcial**, no en la migración financiera e identitaria completa.

**Siguiente acción:** autorizar (a) el despliegue del contrato v2 por `SocCod` en PROD/QA o (b) una lectura de solo lectura de la base SIE de PRODUCCIÓN; luego repetir el PREVIEW y solicitar autorización para el APPLY. **No se avanza a QA/PRODUCCIÓN para escritura sin autorización expresa.**
