# AFILIACIONES-QA-PAYMENT-UX-04 — Bloqueo del modal y controles de pago

> Rama: `integration/niubiz-cert-02-qa` · Commit: `5937cdb` · Ambiente: QA (no PROD).

## ROOT_CAUSE

En `NiubizCheckout.openCheckout` existían dos defectos de máquina de estados:

1. **`openingRef.current` nunca se restablecía tras abrir el checkout.** Se fijaba en `true` al iniciar la apertura y solo se liberaba en los caminos de error; en el camino de éxito (`checkout.open()`) quedaba `true`. Esto bloqueaba cualquier reapertura posterior del botón "PAGA AQUÍ" (la guarda `if (openingRef.current) return`).
2. **El fallo de creación de sesión se enmascaraba.** Al fallar `POST /api/payments`, `startCheckout` dejaba `INIT_FAILED` (con mensaje y botón de reintento), pero `openCheckout` lo sobrescribía con `CHECKOUT_ERROR` (sin reintento), perdiendo el mensaje de error.

Además, la apertura del checkout depende de la creación de sesión (llamada a backend), lo que explica la percepción de apertura lenta; el cálculo del monto ya se resolvía en servidor desde el paso anterior.

## FILES_CHANGED

- `modules/afiliaciones/payments/Components/NiubizCheckout.tsx`

## MODAL_OPEN_RESULT

PASS — el checkout se abre; la creación de sesión mantiene su estado de carga independiente y, si falla, conserva `INIT_FAILED` con reintento.

## MODAL_CLOSE_RESULT

PASS — al abrir el checkout se libera `openingRef.current`, de modo que posteriores aperturas/cierres no requieren recargar la página.

## CHECKBOX_INTERACTION

PASS — el checkbox de "Confirmación de facturación y términos" permanece editable (solo se deshabilita durante `PREPARING_CHECKOUT`/`CHECKOUT_OPEN`/`PROCESSING_PAYMENT`).

## BUTTON_RECOVERY

PASS — tras un error recuperable el botón "PAGA AQUÍ" vuelve a habilitarse y permite reintentar sin duplicar órdenes.

## PAYMENT_IDEMPOTENCY

PASS (sin cambios) — se conservan validación de monto en servidor, autorización temporal, protección ante clics repetidos (`openingRef` + `paymentOperationInFlightRef`) y estados finales confirmados por el servidor.

## E2E_RESULTS

- Unitarias/integración: `modules/afiliaciones/payments` + `consulta` → **352/352 PASS**.
- Typecheck: PASS · ESLint: PASS (0 errores) · Build: PASS · `security:runtime`: PASS.
- E2E de navegador (Playwright/Puppeteer) del flujo completo Niubiz: **no automatizado** (requiere sesión sandbox Niubiz y navegación real; se verifica el endpoint de sesión vía HTTP, ver QA_DEPLOY_STATUS).

## QA_DEPLOY_STATUS

- Workflow "Deploy QA" run `39820277998` → **success**.
- Health `/api/health/live` y `/api/health/ready` → 200; `/api/payments/amount` → 200; PDF TyC → 200.
