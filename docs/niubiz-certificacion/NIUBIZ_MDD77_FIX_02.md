# NIUBIZ-MDD77-FIX-02 — Corrección puntual de MDD77 (bloqueo Registrado/Empleado)

> Documento de evidencia. Ámbito: LOCAL únicamente. Sin despliegues, pagos reales ni cambios de credenciales.

## Estado global

```text
NIUBIZ_MDD77_FIX_02_STATUS          = PARTIAL
MDD77_INVITADO                      = 1 (implementado y validado)
MDD77_REGISTRADO_EMPLEADO           = BLOQUEADO (pendiente de confirmación con Niubiz)
READY_FOR_SANDBOX_CERTIFICATION     = YES (solo para Invitado; Registrado requiere definición)
READY_FOR_PRODUCTION                = NO
```

## Causa raíz

`NiubizPaymentProvider.buildMerchantDefineData()` solo asignaba `MDD77 = 1` para `Invitado` y **omitía** el campo para `Registrado`. La validación `assertSessionDataComplete()` no comprobaba que MDD77 fuera un entero positivo, ni que estuviera presente en los casos que lo exigen.

La guía oficial Niubiz V3 **no está en el repositorio** (confirmado en `NIUBIZ_CERT_01.md` y por búsqueda). La regla citada —"MDD75 = Registrado/Empleado → MDD77 = entero positivo correspondiente al día de registro"— es ambigua: "día de registro" admite al menos tres lecturas (día del mes, antigüedad en días, fecha codificada). Por ello **no se inventa un valor** y se reporta como bloqueo.

## Fuente de la fecha de registro

- El estado `Registrado` se decide por `command.customer.personId`.
- El dato verificable es `Person.createdAt` (`prisma/schema.prisma:214`), ahora expuesto como `registeredAt` en el comando del proveedor (sin transformarlo aún en MDD77).

## Interpretación verificada de MDD77

- `MDD75 = Invitado` → `MDD77 = 1` (confirmado por la regla ya documentada).
- `MDD75 = Registrado/Empleado` → **BLOQUEADO**. No se implementa valor hasta confirmar con Niubiz la definición exacta de "día de registro". El campo se omite deliberadamente (no rompe el pago de usuarios registrados) y, si se incluye, debe ser un entero positivo.

## Archivos modificados

| Archivo | Cambio |
|---|---|
| `Repositories/Interfaces/IPaymentRepository.ts` | agrega `createdAt: Date` al snapshot `person`. |
| `Repositories/PaymentRepository.ts` | selecciona y expone `person.createdAt`. |
| `Providers/PaymentProvider.ts` | agrega `registeredAt?: Date` al comando. |
| `Services/PaymentService.ts` | propaga `application.person.createdAt` como `customer.registeredAt`. |
| `Providers/NiubizPaymentProvider.ts` | valida MDD77 (Invitado=1, entero positivo si presente) y documenta el bloqueo Registrado/Empleado. |
| `Tests/NiubizCertification.test.ts` | pruebas de MDD77 (invitado, registrado, ausente, cero, negativo, decimal, válido). |
| `Tests/PaymentService.test.ts` | prueba de propagación de `registeredAt`. |
| `Tests/PaymentRepository.test.ts` | prueba de selección de `person.createdAt`. |

Sin cambios en `schema.prisma`, sin migraciones, sin modificaciones en Security, Authorization ni Checkout.js.

## Consulta técnica para Niubiz (pendiente de envío)

Solicitar a Niubiz la definición exacta del campo `merchantDefineData.MDD77` para `MDD75 = Registrado/Empleado`:

1. ¿Qué representa exactamente "día de registro": día del mes, antigüedad en días o fecha codificada?
2. Tipo de dato exacto (entero, string, etc.).
3. Rango de valores válidos (mínimo/máximo) y ejemplos concretos.
4. ¿Es obligatorio para `Registrado`/`Empleado` o solo recomendado?
5. ¿Cuál es el valor esperado cuando el cliente se registró el mismo día de la operación?

## Trama final de Session (redactada, Invitado — único caso con MDD77 definido)

```json
{
  "amount": 300,
  "channel": "web",
  "antifraud": {
    "clientIp": "203.0.113.1",
    "merchantDefineData": {
      "MDD4": "applicant@example.com",
      "MDD32": "12345678",
      "MDD75": "Invitado",
      "MDD77": 1
    }
  },
  "dataMap": {
    "cardholderCity": "Lima",
    "cardholderCountry": "PE",
    "cardholderAddress": "Calle Los Canarios 155-157, La Molina",
    "cardholderPostalCode": "15024",
    "cardholderState": "Lima",
    "cardholderPhoneNumber": "999999999"
  }
}
```

> Nota: para `Registrado`/`Empleado`, `MDD77` se omite en la trama actual hasta desbloquear la semántica. No se presentan mocks como transacciones reales.

## Estado de preparación para certificación

- **Invitado:** listo para validación Sandbox (trama completa con MDD77 = 1).
- **Registrado/Empleado:** pendiente de la confirmación técnica de Niubiz sobre la semántica de MDD77.

## Bloqueos pendientes

1. **Semántica de MDD77 para Registrado/Empleado** — requiere respuesta oficial de Niubiz.
2. Autenticidad del callback según contrato oficial (heredado de NIUBIZ-CERT-01).
3. Semántica de `TRANSACTION_DATE` (heredado de NIUBIZ-CERT-01).
4. Configuración de `dataMap` institucional de fallback en QA (heredado de NIUBIZ-CERT-02).
