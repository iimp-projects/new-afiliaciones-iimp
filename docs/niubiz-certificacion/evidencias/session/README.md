# NIUBIZ-CERT-SESSION-EVIDENCE-01 — Evidencias de API Session

> Documento de estado y guía de captura. Ámbito: LOCAL/QA únicamente.
> No se ejecutaron llamadas externas ni se generaron sesiones reales.

## Estado global

```text
SESSION_REQUEST_EVIDENCE   = TEST_ONLY   (redactado, desde código real)
SESSION_RESPONSE_EVIDENCE  = BLOCKED     (requiere sesión real autorizada contra Sandbox)
REAL_SANDBOX_EXECUTED      = NO
```

No se fabricó ninguna respuesta de Sandbox ni se usaron mocks como evidencia real.

## Verificación de la construcción del request (PASS)

La construcción vive en `modules/afiliaciones/payments/Providers/NiubizPaymentProvider.ts`
y `modules/afiliaciones/payments/Services/Niubiz/NiubizSessionService.ts`. El request
contiene exactamente lo exigido:

| Campo | Dónde se genera | Estado |
|---|---|---|
| `MDD4` (correo) | `NiubizPaymentProvider.ts:208` (`buildMerchantDefineData`) | PASS (redactado en evidencia) |
| `MDD32` (id único permanente) | `NiubizPaymentProvider.ts:210-211` (`personId` → fallback `documentNumber`) | PASS (redactado) |
| `MDD75` (Registrado/Invitado/Empleado) | `NiubizPaymentProvider.ts:213-214` | PASS (visible) |
| `MDD77` (Invitado = 1) | `NiubizPaymentProvider.ts:215-217` | PASS (visible) |
| `dataMap` 6 campos del titular | `NiubizPaymentProvider.ts:225-235` (`buildCardholderDataMap`) | PASS (redactados) |
| Ensamblado del body (`amount`, `channel:web`, `antifraud`, `dataMap`) | `NiubizSessionService.ts:33-51` (`buildRequest`) | PASS |
| `POST` + endpoint Sandbox + `Authorization` | `NiubizSessionService.ts:33-51` | PASS (Authorization redactado) |

### Corrección de MDD77 (verificado)

- **Invitado** → `MDD77 = 1` (`NiubizPaymentProvider.ts:215-217`). Confirmado.
- **Registrado/Empleado** → MDD77 se omite deliberadamente: la regla Niubiz V3 exige un
  entero positivo equivalente al "día de registro", cuya semántica exacta no está confirmada.
  No se inventa un valor. Si se incluye, debe ser entero positivo (`assertMdd77`,
  `NiubizPaymentProvider.ts:252-265`). Bloqueo documentado en
  `../NIUBIZ_MDD77_FIX_02.md`.

La evidencia de request se genera con el caso **Invitado** (único con MDD77 definido).

## Búsqueda de evidencia real existente (resultado)

No existe evidencia de una sesión real contra Niubiz Sandbox en el repositorio. Las únicas
referencias a `sessionKey` son mocks de pruebas unitarias:

- `modules/afiliaciones/payments/Tests/NiubizServices.test.ts:62,65,69,79`
- `modules/afiliaciones/payments/DTOs/Niubiz/NiubizSession.dto.ts:25`
- `modules/afiliaciones/payments/Services/Niubiz/NiubizSessionService.ts:69`

Por tanto se preparó el mecanismo temporal de diagnóstico (siguiente sección) y las
evidencias de request se generan como TEST_ONLY desde el código real, no como sesión real.

## Mecanismo temporal de diagnóstico (TEST-only, desactivado por defecto)

- Archivo: `modules/afiliaciones/payments/Services/Niubiz/NiubizSessionDiagnostics.ts`.
- Punto de captura: `NiubizSessionService.createSession` (`NiubizSessionService.ts:76-93`),
  que captura request y response **de la misma sesión** con la misma referencia de
  correlación (`session-XXXXXXXX`).
- Protecciones:
  - Solo se activa con `PAYMENT_ENVIRONMENT=TEST`.
  - Desactivado por defecto: exige `NIUBIZ_TEST_SESSION_DIAGNOSTICS_ENABLED=true`.
  - `redactSessionValue` reemplaza por `[REDACTED]`: `Authorization`, `accessToken`,
    `sessionKey`, `clientIp`, `MDD4`, `MDD31`, `MDD32`, `MDD34` y los seis campos del
    `dataMap`. Conserva nombres de campo, `MDD75` y `MDD77` (no sensibles).
  - Solo `console.info`; no escribe en disco ni en base de datos.
- Pruebas: `modules/afiliaciones/payments/Tests/NiubizSessionDiagnostics.test.ts`.

Salida esperada en logs (cuando está activado):

```text
[NIUBIZ_SESSION_DIAGNOSTIC_REQUEST]  {"correlationId":"session-…","method":"POST","url":"…","headers":{…redactado…},"body":{…redactado…}}
[NIUBIZ_SESSION_DIAGNOSTIC_RESPONSE] {"correlationId":"session-…","httpStatus":201,"body":{"sessionKey":"[REDACTED]"}}
```

## Entregables

| Archivo | Descripción | Estado |
|---|---|---|
| `03-session-request.png` | Una imagen con MDD4, MDD32, MDD75, MDD77 y DataMap juntos (redactados) | TEST_ONLY |
| `03-session-request.json` | Representación legible del request redactado | TEST_ONLY |
| `04-session-response.png` | Aviso de BLOQUEADO + instrucciones de captura (no es una respuesta real) | BLOCKED |
| `generate-session-evidence.ts` | Script reproductible (no ejecuta red) | — |

## Ruta y líneas de código desde las que se obtuvieron

- Request: `modules/afiliaciones/payments/Providers/NiubizPaymentProvider.ts:65-81`
  (`buildSessionRequest`), `206-235` (MDDs y dataMap), y
  `modules/afiliaciones/payments/Services/Niubiz/NiubizSessionService.ts:27-51` (`buildRequest`).
- Response: `modules/afiliaciones/payments/Services/Niubiz/NiubizSessionService.ts:87-95`
  (solo se capturará con una sesión real; hoy BLOCKED).
- Diagnóstico: `modules/afiliaciones/payments/Services/Niubiz/NiubizSessionDiagnostics.ts`.

## Cómo obtener las capturas reales (instrucciones)

1. Confirmar configuración QA: `PAYMENT_PROVIDER=NIUBIZ`, `PAYMENT_ENVIRONMENT=TEST` y los
   parámetros `NIUBIZ_TEST_*` de `NIUBIZ_CERT_02_QA.md` (merchant `456879852`).
2. Activar el diagnóstico solo en TEST:
   `NIUBIZ_TEST_SESSION_DIAGNOSTICS_ENABLED=true`.
3. Iniciar un pago real con un postulante **Invitado** (sin `personId`) para que
   `MDD77 = 1`.
4. Opción A (logs): copiar las dos líneas `NIUBIZ_SESSION_DIAGNOSTIC_*` de la consola del
   servidor; ya vienen redactadas.
5. Opción B (DevTools): `Network` → filtrar `token/session` → abrir la llamada `POST` a
   `https://apisandbox.vnforappstest.com/api.ecommerce/v2/ecommerce/token/session/<merchant>`.
   Copiar "Payload" (request) y "Response". Redactar `Authorization`, `sessionKey` y los
   datos personales antes de adjuntar.
6. Sustituir `04-session-response.png` por una captura real que muestre el `sessionKey`
   protegido y el código HTTP `201`.

## Bloqueos

1. **Respuesta Sandbox**: requiere ejecutar una sesión real autorizada; no autorizada en
   esta tarea.
2. **MDD77 para Registrado/Empleado**: pendiente de confirmación con Niubiz
   (ver `../NIUBIZ_MDD77_FIX_02.md`).
3. **Configuración QA** del `dataMap`/credenciales: ver `../NIUBIZ_CERT_02_QA.md`.
