# Fuente de verdad y transición de escritores

| | |
|---|---|
| Fase | Diseño (no se apaga ningún servicio) |
| Objetivo | Identificar escritores, definir escritor único y planificar transición/rollback |
| Regla | Ningún rollback puede eliminar pagos, documentos ni obligaciones creadas durante la operación del nuevo sistema |

## 1. Inventario de escritores

| # | Escritor | Cómo escribe | Tablas afectadas | ¿Comparte `siemax3`? | ¿Puede operar independiente? |
|---|---|---|---|---|---|
| W1 | **GeneXus legacy** (generación por tandas) | Proceso externo; el PRD indica que el usuario lo apagó (`docs/CUOTAS-ASOCIADOS-PRD.md` §14-15) | `AMSOC30`, `ATESR10` | Sí | Sí (misma base) |
| W2 | **SIE alta/renovación con pago** | `POST /asociados` (`AsociadoService`, sistema `ASO`) | `AMSOC10` (`SocFFMem`), `AMSOC30`, `ATESR10`, `ATVOE10/20`, `ATDOG10/20` | Sí | No: depende de SIE y su base |
| W3 | **SIE alta desde SOC** | `POST /cuotas-socios/asociados` (`AsociadoAltaService`) | `AMSOC10`, `AMSOC30` (`I`+`C`), `ATESR10`, `ATLOG10` | Sí | No |
| W4 | **SIE reincorporación** | Mismo W3 con `reingreso=true` | Nuevo `SocCod` + `I`+`C` + servicios; código anterior intacto | Sí | No |
| W5 | **SIE creación individual legacy** | `POST /cuotas-socios/asociados/{socio}/nueva-cuota` | `AMSOC30` (`C`), `ATESR10`, `ATLOG10` | Sí | No |
| W6 | **SIE creación individual integración** | `POST /integraciones/afi/.../nueva-cuota` | Ídem + idempotencia en `ATLOG10` | Sí | No |
| W7 | **SIE proceso automático** | `TareaCuotasSocios` → `ProcesoCuotasService` | `AMSOC30` (`C`), `ATESR10`, separación `AMSOC10`, `ATLOG10` | Sí | No |
| W8 | **SIE generación masiva de servicios** | `GeneracionCuotasService` | `ATESR10`, `AMSOC30.SocParRIte/2`, `ATLOG10` (no crea cuota) | Sí | No |
| W9 | **SIE pagos / facturación / anulaciones** | `DocumentoRepository`, `AnulacionVoucherRepository`, `TareaPagosSap` | `AMSOC30` (`ACt/Sdo/DTi/DPv/DNu/DFc`), `AMSOC10.SocFFMem`, `ATVOE10/20`, `ATDOG10/20` | Sí | No |
| W10 | **Afiliaciones (orquestador)** | `QuotaCreationService` → API SIE + sync PostgreSQL | No escribe `siemax3`; escribe su propia base | **No** | Sí, pero depende de SIE para crear |

Evidencia: `docs/SIE-QUOTAS-AUDIT-01.md` §7.5; código citado en ese informe.

## 2. Autoridad actual por operación

| Operación | Autoridad actual | Réplica en Afiliaciones |
|---|---|---|
| Generar cuota individual | SIE (W5/W6) | Orquesta y sincroniza |
| Generar cuota automática | SIE (W7) | Solo lectura/espejo |
| Generar servicios contables | SIE (W8) | No |
| Consultar cuotas | SIE | Sí (`associate_quotas`) |
| Modificar cuota (importe/período) | **No existe** endpoint de edición; solo generación | No |
| Asignar empresa a cuotas | SIE (`PUT .../empresa`) | No |
| Registrar pagos | SIE (W9) | No |
| Facturar | SIE (W9) | No |
| Actualizar saldos | SIE (W9) | No (el espejo no tiene saldo) |
| Configurar tarifas | SIE (`ABTSO10`, W5/W6) | No |
| Separar socios | SIE (W7/W8) | No |
| Auditar | SIE (`ATLOG10`) | Parcial (`auditLog` de creación/sync) |

## 3. Estrategia de escritor único

### 3.1 Estado actual (hasta autorización)

- **SIE es el único escritor** de cuotas, pagos, facturación, saldos y tarifas.
- Afiliaciones **no escribe** en `siemax3`; solo llama a la API de SIE y sincroniza su PostgreSQL.
- GeneXus debe permanecer apagado **para la generación**; si se reactiva, hay riesgo de duplicación (dos generadores sobre la misma base). **La implementación local de Tarifas (T1) no requiere apagar GeneXus**; el apagado se exige antes del cutover de generación.

### 3.2 Transición propuesta

| Etapa | Escritor de generación | Afiliaciones | Condición |
|---|---|---|---|
| T0 (actual) | SIE | Espejo + orquestador | GeneXus apagado para generación |
| T1 | SIE | Espejo + Tarifas (lectura/administración según decisión) | Fase Tarifas aprobada; **no requiere apagado de GeneXus** |
| T2 | SIE | Cálculo en sombra (no escribe) + conciliación | Contrato financiero ampliado |
| T3 | SIE (individual) / Afiliaciones (sombra) | Generación nativa en sombra, flag off | Paridad de decisión |
| T4 | **Afiliaciones** | Escritor de generación individual | Cutover autorizado; SIE deja de generar individual |
| T5 | Afiliaciones | Escritor de generación masiva/automática | Cutover por etapas |
| T6 | Afiliaciones | Facturación/pagos según decisión | Fase 7 |

### 3.3 Reglas de convivencia

1. **Una sola escritura por obligación.** No crear la misma cuota en SIE y Afiliaciones.
2. **Idempotencia por período/intención**, no solo por clave (ver contrato §19).
3. **Outbox** para escrituras hacia el otro sistema y reintentos.
4. **Conciliación previa** a cualquier cutover; no avanzar con diferencias no explicadas.
5. **Flags** (`QUOTA_CREATE_ENABLED`, futuro `QUOTA_GENERATION_NATIVE`) apagados por defecto.
6. **Auditoría correlacionada** (`correlationId`, `idempotencyKey`).

## 4. Transición y cuotas generadas después del cutover

- Las cuotas creadas por SIE antes del cutover se conservan y se replican.
- Las cuotas creadas por Afiliaciones después del cutover deben:
  - registrarse en `AMSOC30`/`ATESR10` (si se mantiene la base compartida) **o** en el modelo nativo con un mecanismo de publicación hacia SIE;
  - no ser regeneradas por SIE (SIE debe dejar de generar);
  - quedar conciliadas por `SocCod+SocPagIte`.
- Si Afiliaciones usa su propia base y SIE sigue facturando, se necesita un **puente** (vista/outbox) para que SIE vea las obligaciones; no duplicar la cuota.

## 5. Rollback

El rollback **no debe eliminar**:

- pagos registrados,
- documentos emitidos,
- obligaciones (cuotas) creadas,
- asientos/auditoría.

Estrategia:

1. Apagar la generación nativa (flag off) y volver a SIE como generador.
2. Mantener las cuotas creadas por Afiliaciones y conciliarlas; no borrarlas.
3. Reconciliar pagos/documentos; si hay documentos emitidos, preservarlos y ajustar por nota de crédito/anulación según el flujo vigente.
4. Restaurar respaldo **solo** si hay corrupción, no para “deshacer” obligaciones válidas.
5. Documentar el estado final y las diferencias.

## 6. Riesgos de mantener dos escritores

| Riesgo | Evidencia | Mitigación |
|---|---|---|
| Duplicación de obligaciones | Sin `UNIQUE` natural; idempotencia en log | Escritor único + unique + outbox |
| Divergencia de saldos | Espejo sin saldo | Contrato financiero + conciliación |
| Pérdida de registros | Sync parcial (1 PARTIAL; 233 NOT_FOUND) | Reintentos + reconciliación |
| Conflictos de identificadores | `SocPagIte=MAX+1`; reincorporaciones | Secuencia/unique + código vigente |
| Escrituras parciales | Transacción por socio | Reconciliación por ítem |
| Inconsistencia financiera | 4.282 saldos inconsistentes | No corregir sin decisión; conciliar |
| Duplicación por reintentos | Timeout incierto | Idempotencia por período/intención |

## 7. Criterios de aceptación

1. Inventario de escritores completo y aprobado.
2. Escritor único designado por operación y por etapa.
3. Estado de GeneXus documentado; apagado verificado antes del cutover de generación (no es requisito para Tarifas local).
4. Idempotencia/unique definidos antes del cutover.
5. Conciliación previa y posterior al cutover.
6. Rollback probado que preserve pagos, documentos y obligaciones.
7. Sin cambios de infraestructura ni apagado de servicios en esta fase.
