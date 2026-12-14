# SIE-DIRECTORY-FINAL-RECONCILIATION-01 — Explicación del contador del Directorio (11.877)

- Objetivo: explicar por qué el Directorio de Asociados muestra 11.877 registros cuando el padrón institucional tiene 12.320+ códigos.
- Fecha: 2026-12-10.
- Conclusión: **no existe defecto**. El Directorio cuenta **personas únicas**, no códigos institucionales.

---

## 1. Diagnóstico (READ-ONLY, PROD)

El Directorio se genera en `modules/afiliaciones/asociados/Actions/asociados.actions.ts` (`fetchAsociadosAction`), que combina dos conjuntos y cuenta **una card por persona**:

- **V2 (postulantes):** `membershipApplication` con `status = COMPLETED` y `deletedAt = null`, deduplicadas por `personId`.
- **Histórico (SIE):** `sieAssociateRecord` con `provider = SIE`, `linkStatus = LINKED`, cuya persona **no** tiene postulación COMPLETA, deduplicadas por `personId`.

`total = v2Total + histTotal` (personas únicas, nunca códigos).

Reproducción exacta (misma consulta Prisma contra PROD):

| Componente | Valor |
|---|---:|
| Postulaciones COMPLETAS (V2) crudas | 3.185 |
| Personas V2 únicas | **3.180** |
| Registros SIE históricos crudos | 9.351 |
| Personas históricas únicas | **8.697** |
| **Directorio total** | **11.877** |

---

## 2. Tabla comparativa

| Indicador | SIE | PostgreSQL PROD | Directorio |
|---|---:|---:|---:|
| Códigos institucionales | 12.321 | 12.321 | — |
| Códigos vinculados a persona | — | 12.315 | — |
| Códigos sin vinculación | — | 6 | — |
| Documentos únicos | 11.655 | — | — |
| Personas únicas vinculadas | — | 11.650 | — |
| Personas con múltiples códigos | — | 353 | — |
| Personas mostradas | — | — | **11.877** |

> El universo SIE creció de 12.320 (referencia V2-06) a 12.321 (un alta posterior). PROD está sincronizado: **0 faltantes, 0 extra** (comparación por conjuntos exactos).

---

## 3. Por qué la diferencia (443)

La diferencia entre códigos y personas del Directorio **no es un defecto**; es la combinación de tres efectos reales:

| Efecto | Aporte |
|---|---:|
| Personas con múltiples códigos (353) — cada una aporta códigos extra | +665 |
| Postulantes V2 sin código institucional (227) — están en el Directorio pero no en el padrón | −227 |
| Códigos sin vinculación (6 excepciones de tipo 0/A) | +6 |
| **Diferencia neta (12.321 − 11.877)** | **444** |

Con la cifra de referencia 12.320 la diferencia era 443; con el universo actual (12.321) es 444. En ambos casos es la misma explicación: **personas ≠ códigos**.

Desglose del Directorio (11.877):

- 3.180 postulantes V2 (de los cuales 2.953 también tienen código SIE y 227 aún no).
- 8.697 personas históricas SIE (sin postulación COMPLETA).

`3.180 + 8.697 = 11.877`; `11.650 (personas con código) + 227 (V2 sin código) = 11.877`.

---

## 4. Excepciones institucionales (aisladas y documentadas)

- `08401` — conflicto de identidad (CE con varias personas locales). Vinculado, en revisión.
- `10168` / `10254` — una identidad DNI con dos códigos `Vigente=true` (fusión pendiente en el IIMP).
- `03139`, `03220`, `05518`, `05918`, `07167`, `07281` — tipos documentales 0/A **sin vinculación** (6 códigos).

Estos 6 códigos sin vinculación son los únicos códigos institucionales que **no** aparecen en el Directorio (porque no tienen persona asociada). El resto (12.315) son consultables.

---

## 5. Validación funcional (sesión administrativa autorizada)

- Login con usuario seed (`super_admin.01@iimp.org.pe`) → sesión establecida (cookie `session-token`).
- `/intranet/asociados` → **200** (el Directorio carga).
- El contador 11.877 se reproduce exactamente con la consulta real (Prisma) contra PROD.

> La exportación `/api/afiliaciones/asociados/export` devolvió **504** (timeout) por el volumen (11.877 personas con todas sus relaciones). No es un defecto de conteo del Directorio, pero evidencia que la exportación completa es pesada y podría requerir paginación/asíncronía en una mejora separada (fuera de alcance).

---

## 6. Resultado

La discrepancia está **completamente explicada**:

- El Directorio muestra **11.877 personas únicas** (correcto).
- El padrón tiene **12.321 códigos** (correcto; 12.320 era la cifra previa al alta reciente).
- La diferencia (443/444) es el efecto neto de **personas con múltiples códigos**, **postulantes V2 sin código** y **códigos sin vinculación (excepciones)**.
- Todos los códigos vinculados son consultables administrativamente; los 6 códigos sin vinculación son excepciones de identidad documentadas.

**Dictamen: `SIE-DIRECTORY-FINAL-RECONCILED`**
