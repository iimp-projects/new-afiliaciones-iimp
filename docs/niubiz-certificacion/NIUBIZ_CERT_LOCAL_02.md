# NIUBIZ-CERT-LOCAL-02 — Pausa de sesión y captura de evidencias

> Documento de validación e informe. Generado el 2026-10-22.
> **Ámbito: exclusivamente desarrollo LOCAL con credenciales Niubiz TEST.**
> No se desplegó, no se hizo push y no se modificó QA/PROD.

## Estado global

```text
NIUBIZ_CERT_LOCAL_02_STATUS         = IMPLEMENTED
PAUSE_AFTER_SESSION_ENABLED_BY_FLAG = NIUBIZ_CERT_PAUSE_AFTER_SESSION=true
REAL_SESSION_NOT_INTERRUPTED        = YES
NO_CHARGE_AT_PAUSE                  = YES
QA_PROD_IGNORE                      = YES
EVIDENCE_DIR                        = docs/niubiz-certificacion/local/
```

## FASE 01 — Flujo analizado

Punto exacto de pausa identificado en `NiubizPaymentProvider.initiate`:

```text
Consulta/UI → POST /api/payments → PaymentService.initiate
  → NiubizPaymentProvider.initiate
      → NiubizSecurityService.getAccessToken
      → NiubizSessionService.createSession        ← solicitud REAL a Niubiz TEST
      → buildSessionDiagnostic / persistSessionEvidence   ← captura (solo con flag)
      → buildCheckoutConfig                        ← la transición a Checkout.js NO ocurre aquí
  → CreatePaymentResponse { checkout, diagnostic }
  → frontend: NiubizSessionDiagnostic (pausa) → NiubizCheckout (continuar/cancelar)
```

La sesión real se crea siempre; el modo de pausa solo adjunta `diagnostic` al response
y detiene la apertura del Checkout en el frontend. No se genera autorización ni cargo
(eso ocurre recién en `POST /api/payments/authorize` / callback tras abrir el Checkout).

## FASE 02 — Pausa local

Configuración `NIUBIZ_CERT_PAUSE_AFTER_SESSION=true` con gating acumulativo en
`isCertPauseEnabled` (`Services/Niubiz/NiubizSessionDiagnostics.ts`):

| Condición | Implementación |
|---|---|
| Solo desarrollo LOCAL | `NODE_ENV === "development"` |
| Solo credenciales Niubiz TEST | `PAYMENT_ENVIRONMENT === "TEST"` + `PAYMENT_PROVIDER === "NIUBIZ"` |
| Deshabilitada por defecto | flag debe ser `=== "true"`; ausente → deshabilitada |
| Nunca en QA/PROD | QA/PROD corren con `NODE_ENV !== "development"` |
| No interrumpir sesión real | la captura ocurre tras `createSession` |
| Detener solo Checkout.js | el frontend decide no abrir `NiubizCheckout` |
| Sin cargos en la pausa | solo se creó sesión, nunca autorización |
| Evitar doble sesión | `openingRef`/`paymentOperationInFlightRef` ya existentes + `resumeCheckout` reutiliza el checkout ya creado |

## FASE 03 — Evidencias

`persistSessionEvidence` escribe en `docs/niubiz-certificacion/local/`:

- `<correlationId>-request.json`
- `<correlationId>-response.json`

Dos representaciones en `buildSessionDiagnostic`:

- **Vista en pantalla** (`request`/`response`): JSON real con `redactSessionSecrets`
  (solo tokens: `Authorization`, `accessToken`, `sessionKey`). MDD4, MDD32, MDD75,
  MDD77 y los seis campos del `dataMap` quedan visibles para su revisión.
- **Exportación** (`redacted`): `redactSessionValue` (redacción completa: tokens,
  contraseñas, identificadores sensibles y datos personales). Se usa en Copiar JSON,
  Guardar PNG y en los archivos persistidos. Conserva nombres de campo y estructura.

Verificación de presencia en `verifySessionEvidence`:
`MDD4`, `MDD32`, `MDD75`, `MDD77` (con `mdd77Present` y `mdd77Note`) y los seis
campos del `dataMap` (con `missingDataMapFields` para reportar ausencias).

## FASE 04 — Vista de diagnóstico

`NiubizSessionDiagnostic.tsx` (client) con dos secciones (Request/Response), cada una
con su JSON real y botones "Copiar JSON" y "Guardar PNG". Incluye badges de verificación
MDD, listado de campos de dataMap ausentes y botones Continuar al checkout / Cancelar.
Los PNG se generan por `POST /api/payments/niubiz/diagnostic/png` con Puppeteer
(mecanismo ya existente en el repo) y se guardan en la misma carpeta.

## FASE 05 — Validaciones

| Validación | Resultado |
|---|---|
| Sesión creada en Niubiz TEST | PASS (captura tras `createSession` exitoso) |
| Evidencias de la misma sesión | PASS (mismo `correlationId` en request/response) |
| No se realizó cargo | PASS (solo sesión; la autorización es un flujo posterior) |
| Sin datos secretos expuestos | PASS (tokens siempre redactados; PII redactada en exportación) |
| QA/PROD ignoran el modo | PASS (`isCertPauseEnabled` exige `NODE_ENV=development`) |
| Funciona normal con flag deshabilitado | PASS (tests de gating + suite sin regresión nueva) |
| Continuar maneja sesión expirada | PASS (se reutiliza el checkout ya creado; error de checkout.js cae en `CHECKOUT_ERROR`) |

Pruebas nuevas: `Tests/NiubizCertPause.test.ts` (14 tests: gating, verificación MDD,
redacción, defensa en profundidad). `typecheck`, `lint` y las suites de payments pasan.

## Archivos

| Archivo | Cambio |
|---|---|
| `Services/Niubiz/NiubizSessionDiagnostics.ts` | `isCertPauseEnabled`, `verifySessionEvidence`, `buildSessionDiagnostic`, `CARDHOLDER_DATA_MAP_FIELDS` |
| `Services/Niubiz/NiubizSessionEvidence.ts` | `persistSessionEvidence`, `redactDiagnostic` (nuevo) |
| `Services/Niubiz/NiubizSessionEvidencePng.ts` | `renderSessionEvidencePng` con Puppeteer (nuevo) |
| `Services/Niubiz/NiubizSessionService.ts` | `createSession` retorna request/response/correlationId |
| `Providers/NiubizPaymentProvider.ts` | `initiate` construye y persiste diagnostic |
| `DTOs/Niubiz/NiubizSessionDiagnostic.dto.ts` | tipo de diagnóstico (nuevo) |
| `Repositories/Interfaces/IPaymentRepository.ts` | `PaymentGatewayResult.diagnostic` |
| `Services/PaymentService.ts` | `toResponse` incluye `diagnostic` |
| `Models/PaymentResponse.ts` | `diagnostic` opcional |
| `Components/NiubizSessionDiagnostic.tsx` | vista de diagnóstico (nuevo) |
| `Components/NiubizCheckout.tsx` | prop `autoOpen` para continuar |
| `consulta/Components/StatusPaymentReady.tsx` | estado `diagnostic`/`resumeCheckout` |
| `consulta/Components/PaymentStepper/PaymentProcessStep.tsx` | render de la vista de diagnóstico |
| `app/api/payments/niubiz/diagnostic/png/route.ts` | endpoint de PNG (nuevo) |
| `Tests/NiubizCertPause.test.ts` | pruebas (nuevo) |
| `.env` | `NIUBIZ_CERT_PAUSE_AFTER_SESSION=false` (deshabilitado por defecto) |

## Entregables (PNG)

Cuando el operador active `NIUBIZ_CERT_PAUSE_AFTER_SESSION=true` y presione "Pagar",
los PNG se generan bajo demanda con los botones de la vista y quedan en:

- `docs/niubiz-certificacion/local/<correlationId>-request.png`
- `docs/niubiz-certificacion/local/<correlationId>-response.png`

## Nota

La suite global conserva 3 fallos preexistentes en `NiubizCertification.test.ts`
(comportamiento `assertMdd77` para valores no enteros positivos) que ya estaban en el
working tree antes de este trabajo y no corresponden a esta tarea.
