# Afiliaciones IIMP — Flujo completo de postulación (end-to-end)

> Referencia funcional verificada contra el código de `C:\xampp\htdocs\afiliaciones-iimp` y comparada con
> `C:\xampp\htdocs\inscripciones-perumin` (PERUMIN 38). Este documento describe **qué ocurre, en qué orden,
> quién llama a quién, qué se guarda y cómo se recupera**. Toda afirmación cita ruta + número de línea.
> Lo que no pudo verificarse con código o pruebas se marca `NO VERIFICADO`.

---

## 0. Resumen de arquitectura

```
Página /postulacion/{asociado|estudiante}
  └─ ApplicationView (orquestador cliente)
       └─ PersonalDataStep (Paso 1: búsqueda documental + datos)
       │    ├─ applicationApi.validateDocument  → POST /api/afiliaciones/postulacion/validate-document
       │    │     └─ ValidateDocumentService → ApplicationLookupService → ApplicationLookupRepository (Prisma)
       │    │        (si no existe y es DNI) → ApisNetPeService (RENIEC, apis.net.pe)
       │    ├─ (si existe) ExistingApplicationGate → OTP (send/verify) → cookie
       │    └─ applicationApi.start            → POST /api/afiliaciones/postulacion
       │         └─ StartApplicationService → ApplicationRepository.createDraftIfAllowed (INSERT + cookie)
       │    └─ applicationApi.uploadFile       → POST /api/afiliaciones/postulacion/upload (S3)
       │    └─ applicationApi.updateDraft      → PATCH /api/afiliaciones/postulacion/[trackingCode]
       │         └─ UpdateDraftService → ApplicationRepository.updateDraft
       └─ ... pasos 2..N (guardado idéntico vía updateDraft)
       └─ DeclarationStep.submitFinalApplication → applicationApi.submit
            └─ POST /api/afiliaciones/postulacion/[trackingCode]/submit
                 └─ SubmitApplicationService → ApplicationRepository.submitApplication (transacción Prisma)
```

**Capas dominantes** (según `AGENTS.md` y el código): View/Component → `ApplicationApi` (cliente) → Route Handler →
`*Service` → `*Repository` → Prisma. Excepción heredada documentada: `UpdateDraftService` usa `prisma` directamente
para observaciones (no ampliar sin motivo explícito).

---

## FASE 1 — Inicio de postulación

### 1.1 Entrada

- Página pública `/postulacion` es una *landing* de marketing (`app/postulacion/page.tsx:573` usa `"use client"`; el bloque
  comentado de arriba es una versión anterior). Conduce a dos rutas:
  - `/postulacion/asociado` → `app/postulacion/asociado/page.tsx:13` → `ApplicationView membershipType=ACTIVE`.
  - `/postulacion/estudiante` → `app/postulacion/estudiante/page.tsx:13` → `ApplicationView membershipType=STUDENT`.
- Ambas páginas son *server components* que leen `searchParams.trackingCode` y se lo pasan al orquestador
  (`asociado/page.tsx:9-16`, `estudiante/page.tsx:9-16`). Si `trackingCode` no viene en la URL, arranca una postulación nueva.

### 1.2 Qué ocurre al entrar por primera vez (sin trackingCode)

`ApplicationView` monta con estado inicial (`ApplicationView.tsx`):
- `application = trackingCode ?? null` (línea 70) → `null` (postulación nueva).
- `applicationId = null` (línea 73).
- `currentStep = 1`, `completedSteps = []` (líneas 91-92).
- `draft` inicializado con `membershipType` y el resto vacío (líneas 87-90).
- `initialize()` (línea 101) hace `if (!trackingCode) return;` (línea 102): **no llama a ningún endpoint** cuando no hay trackingCode.

El Paso 1 (`PersonalDataStep`) se renderiza en `ApplicationView.tsx:560-569`. El `ApplicationFooter` muestra
"Guardar y Continuar" (línea 629-636).

### 1.3 Campos habilitados al inicio

En `PersonalDataStep.tsx`:
- Estado `isFormEnabled = false` inicial (línea 640). Casi todos los campos de datos personales se renderizan con
  `disabled={!isFormEnabled}` (p.ej. nombres línea 1262, celular 1347, correo 1361, etc.).
- Sólo están habilitados desde el inicio: **Tipo de documento** (`SimpleSelect`, líneas 1159-1172, `disabled={false}`) y
  **Número de documento** (input + botón lupa, líneas 1181-1231).
- `updateField("documentType", …)` (líneas 893-901): al elegir **CE o PASSPORT** habilita el formulario (`setIsFormEnabled(true)`);
  al elegir **DNI** lo deshabilita (`setIsFormEnabled(false)`) hasta que se ejecute la búsqueda.

### 1.4 Selección del tipo de documento

Opciones fijas (`PersonalDataStep.tsx:1160-1164`): `DNI`, `CE` (Carné de Extranjería), `PASSPORT`.
No se consultan desde un catálogo; son literales del componente.

### 1.5 Qué ocurre al escribir DNI / CE / pasaporte

`updateField("documentNumber", …)` (líneas 876-883):
- `DNI`: `replace(/\D/g, "").slice(0, 8)`.
- `CE`/`PASSPORT`: `replace(/[^A-Za-z0-9]/gi, "").slice(0, 12)`.
Cualquier cambio de documento o número resetea el estado de búsqueda y desbloquea/desbloquea según el tipo.

### 1.6 Qué ejecuta exactamente el botón de búsqueda (lupa)

`handleSearchDocument()` (`PersonalDataStep.tsx:802-859`):
1. Marca `documentType`/`documentNumber` como tocados y valida con `PersonalInformationValidator`; si hay error,
   muestra mensaje y retorna **sin llamar al servidor** (líneas 809-823).
2. `setIsSearching(true)`, `setIsFormEnabled(false)` (líneas 825-828).
3. `await applicationApi.validateDocument(documentType, documentNumber, affiliateType)` (líneas 831-835).

### 1.7 Endpoint llamado

`ApplicationApi.validateDocument` (`ApplicationApi.ts:66-78`) → `POST /api/afiliaciones/postulacion/validate-document`
con cuerpo `{ documentType, documentNumber, affiliateType? }`.

Route handler `app/api/afiliaciones/postulacion/validate-document/route.ts`:
- Aplica rate-limit por IP (`verificationTokenRateLimiter.consume("validate-document", ip, 10, 15)`, línea 9): 10 consultas / 15 min.
- Parseo JSON, instancia `ValidateDocumentService` y ejecuta (líneas 12-14).
- Respuesta con `Cache-Control: no-store` (línea 15).

### 1.8 Proveedor consultado

`ValidateDocumentService.execute` (`ValidateDocumentService.ts`):
1. `new ApplicationLookupService().lookup(...)` **primero** (línea 8) — búsqueda local en PostgreSQL.
2. Si `result.hasApplication` o `documentType !== "DNI"` → retorna tal cual (línea 9). **No hay consulta RENIEC para CE/PASSPORT ni cuando ya existe una postulación.**
3. Si hay `affiliateType` y no hay aplicación en ese tipo, repite el lookup **sin** `affiliateType` (líneas 11-14) para no
   exponer por RENIEC a un postulante que ya tiene solicitud del *otro* tipo.
4. Recién entonces consulta **RENIEC** vía `ApisNetPeService.getDni` (`ValidateDocumentService.ts:16`,
   `ApisNetPeService.ts:15-27`) contra `https://api.apis.net.pe/v2/reniec/dni?numero=…` con token `APIS_NET_PE_TOKEN`
   (`next: { revalidate: 3600 }`, línea 19).

### 1.9 Qué ocurre si encuentra datos (RENIEC)

`ValidateDocumentService.ts:17-19`: si `person.nombres` existe y `numeroDocumento === documentNumber.trim()`, devuelve
`{ ...result, person: { firstName, paternalLastName, maternalLastName } }`.

El frontend (`PersonalDataStep.tsx:837-850`):
- `hasApplication === true` → `setLookup(response)` y se abre el `ExistingApplicationGate` (línea 1099).
- `hasApplication === false` y `response.person?.firstName` → `setIsReniecFetched(true)`, rellena `names`,
  `fatherLastName`, `motherLastName` (líneas 842-844) y muestra "Datos identificados exitosamente". Los campos de nombre
  quedan **bloqueados** (`disabled={!isFormEnabled || isReniecFetched}`, líneas 1262/1276/1292) — se confía en RENIEC.

### 1.10 Qué ocurre si NO encuentra datos

`ValidateDocumentService.ts:23`: devuelve `{ ...result, person: null }`.

Frontend (`PersonalDataStep.tsx:845-849`):
- DNI sin datos → mensaje de advertencia: "No pudimos consultar los datos automáticamente. Puedes completar la información manualmente."
- CE/PASSPORT → mensaje de éxito: "Puedes iniciar una nueva postulación. Ingresa tus datos para continuar."
- `setIsFormEnabled(true)` (línea 840) — el formulario se habilita para captura manual.

### 1.11 Qué ocurre si la API falla o devuelve 429

- 429 (rate-limit del endpoint): `applicationApi.request` (`ApplicationApi.ts:234-238`) lanza `ApplicationApiError` con
  status 429. El `catch` de `handleSearchDocument` (`PersonalDataStep.tsx:851-856`) muestra mensaje genérico
  "Ocurrió un error al consultar el documento en el servidor." y **NO** habilita el formulario (queda bloqueado, `isFormEnabled` se mantuvo false).
- Fallo de RENIEC (provider down): `ApisNetPeService.getDni` captura y retorna `null` (líneas 23-26); el servicio
  devuelve `person: null` y el frontend permite captura manual (línea 847).
- Error interno del endpoint: `route.ts:18` → 500 `{ message: "Error interno" }`.

### 1.12 Cuándo se permite continuar

El formulario se habilita (`isFormEnabled = true`) en tres casos:
1. CE/PASSPORT elegido (línea 896).
2. DNI sin postulación previa: búsqueda exitosa sin `hasApplication` (línea 840).
3. `ExistingApplicationGate` cerrado con "Iniciar nueva postulación" (`onStartNew`, línea 1099).

El botón "Guardar y Continuar" sólo progresa si el paso valida (`submit()` del `StepRef`, líneas 939-998) y
`onSave` → `onNext` se completa.

---

## FASE 2 — Detección de postulaciones existentes

### 2.1 Cuándo se consulta `membership_applications`

Siempre que se pulsa la lupa: `ApplicationLookupRepository.find` (`ApplicationLookupRepository.ts:8-10`) ejecuta
`prisma.membershipApplication.findMany` con `where { documentType, documentNumber, deletedAt: null, ...(affiliateType ? { affiliateType } : {}) }`,
ordenado `createdAt desc, id desc`. La búsqueda es **anterior** a `validate-document`/RENIEC (ver FASE 1.8).

### 2.2 Datos usados para buscar

`documentType` + `documentNumber` (+ `affiliateType` si el flujo lo envía). No se busca por correo ni teléfono.
Validación de entrada con Zod en `ApplicationLookupService.ts:8` (`applicationIdentitySchema`): `DNI|CE|PASSPORT`,
`documentNumber` trim, min 4 / max 20, `^[a-zA-Z0-9]+$`.

### 2.3 Antes o después de validate-document

**Antes.** `validate-document` es el endpoint; su *primer paso interno* es el lookup de `membership_applications`
(`ValidateDocumentService.ts:7-8`). La consulta RENIEC es posterior y condicionada (sólo DNI y sin aplicación).

### 2.4 Estados que permiten recuperar una postulación

El lookup `find` devuelve **todas** las aplicaciones del documento **sin filtrar por estado** (`ApplicationLookupRepository.ts:9`).
La decisión de *qué hacer* se toma después:
- `blocksNewApplication(status)` = `status !== "REJECTED"` (`ApplicationAction.ts:5`) → cualquier estado salvo `REJECTED` bloquea iniciar una nueva.
- `canEditApplication(status)` = `DRAFT` o `OBSERVED` (`ApplicationAction.ts:7`) → recuperable/editable.
- `canSubmitApplication(status)` = `DRAFT` (`ApplicationAction.ts:6`).
- `currentApplicationStates` = `DRAFT, PENDING, UNDER_EVALUACION, OBSERVED, RESOLVED, READY_FOR_PAYMENT` (`ApplicationAction.ts:4`).

### 2.5 Si existen varias postulaciones

`ApplicationLookupService.lookup` (`ApplicationLookupService.ts:16-22`):
- Agrupa las coincidencias por **contacto** (clave `email.trim().toLowerCase()` + `phone.trim()`), no por estado. Así no se
  revela cuántas postulaciones ni sus estados, sólo "grupos de contacto".
- Devuelve `options` (una por contacto distinto), `context` (challenge cifrado de la primera opción) y `channels` (enmascarados).
- El frontend (`ExistingApplicationGate.tsx:18-23`) auto-selecciona la opción si `options.length === 1`; si hay varias,
  muestra la lista de "Medios registrados" para que el usuario elija (línea 76).

### 2.6 Si existe una postulación incompleta (DRAFT)

El gate muestra el estado `DRAFT` con acción `DRAFT_RECOVERY` ("Borrador") y `recoveryUrl`
(`ApplicationAccessService.list`, línea 30). Al navegar, redirige a `/postulacion/{tipo}?trackingCode=…`
(`ExistingApplicationGate.tsx:68`, `ApplicationAction.ts:11`).

### 2.7 Si existe una postulación enviada (PENDING, etc.)

El gate muestra la acción correspondiente del estado (`ApplicationAction.ts` matriz líneas 10-19):
`VIEW_STATUS` / `REVIEW_OBSERVATIONS` / `CONTINUE_PAYMENT` / etc. Sólo `DRAFT` genera `recoveryUrl` (ver 2.6);
el resto redirige a `/consulta?applicationId=…` (`ExistingApplicationGate.tsx:68`).

### 2.8 Cómo se evitan duplicados

1. **Lookup temprano** (FASE 1.8): si `hasApplication`, no se pre-rellena por RENIEC y se abre el gate.
2. **Lock advisory + re-chequeo al crear** (`ApplicationRepository.createDraftIfAllowed`, líneas 18-23):
   `pg_advisory_xact_lock(hashtext("tipo:num:tipoAfiliación"))`, luego `findMany` y si algún `blocksNewApplication`
   → `APPLICATION_EXISTS`.
3. **Verificación de contacto/email únicos** (`assertContactUnique` líneas 321-352 y `assertEmailIdentityAvailable` 302-311).
4. **Re-chequeo al submit** (`validateBusinessRules` líneas 282-299): busca otra aplicación vigente
   (`currentApplicationStates + COMPLETED`) para el mismo documento/tipo y lanza `APPLICATION_EXISTS`.

### 2.9 Información devuelta al frontend

`ValidationResponseDTO` (`validation-response.dto.ts`): `hasApplication`, `requiresVerification`, `context`,
`channels` (enmascarados), `options` (grupos de contacto con `context` + `channels`), `person` (sólo RENIEC para DNI nuevo).
Nunca se devuelve el `draftData`, el estado interno, el `trackingCode`, ni correos/teléfonos completos en el lookup.

### 2.10 Protección frente a enumeración — HALLAZGO IMPORTANTE

Hay **dos** canales de lookup con distinta exposición:

| Endpoint | Servicio | Expone existencia | Expone contactos |
|---|---|---|---|
| `POST /api/afiliaciones/postulacion/validate-document` | `ValidateDocumentService` → `ApplicationLookupService.lookup` | **SÍ** (`hasApplication: boolean`) | **SÍ parcial**: `destinationChannels` enmascara teléfono (`*** *** 123`) y correo (`a***@dominio.com`) (`Verification.ts:34-50`) |
| `POST /api/consulta/verification` | `QueryVerificationService.lookup` | **NO** (respuesta byte-idéntica) | **NO** (`genericChannels` sólo devuelve canales globalmente habilitados, `Verification.ts:24-32`) |

**Riesgo documentado tal cual funciona:** el flujo de *postulación* (`validate-document`) **revela la existencia** de
una postulación (`hasApplication`) y **contactos parcialmente enmascarados** (últimos 3 dígitos del teléfono, primera letra y
dominio del correo) **antes de verificar ningún OTP**. El flujo de *consulta pública* (`/api/consulta/verification`) sí es
anti-enumeración. Para PERUMIN se recomienda usar el patrón anti-enumeración del flujo público (ver FASE 8/9).

---

## FASE 3 — Creación y guardado del borrador

### 3.1 Cuándo se inserta la fila en PostgreSQL

Al guardar el Paso 1: `ApplicationView.savePersonalInformation` (`ApplicationView.tsx:143-181`). Si no existe
`application`, llama `api.start(...)` (línea 152) → `POST /api/afiliaciones/postulacion`
(`app/api/afiliaciones/postulacion/route.ts`). El INSERT ocurre en `ApplicationRepository.createDraftIfAllowed`
(`ApplicationRepository.ts:28`) **dentro de una transacción** tras los checks de duplicados/contacto.

### 3.2 Campos guardados inicialmente

`createDraftIfAllowed` crea (`ApplicationRepository.ts:28`):
- `applicationCode` = `APP-${Date.now()}` (`StartApplicationService.ts:60`).
- `trackingCode` = `randomUUID()` (`StartApplicationService.ts:66`).
- `documentType`, `documentNumber`, `affiliateType`, `email`, `phone` (del DTO `start-application.dto.ts`).
- `status = "DRAFT"`, `currentStep = 1`, `draftData = {}`.

### 3.3 Cómo se genera el código de seguimiento

`trackingCode` = `randomUUID()` (`StartApplicationService.ts:64-68`). `applicationCode` es `APP-<timestamp>` (legible para humanos).

### 3.4 Qué queda en draftData

`draftData` es un JSON (columna `MembershipApplication.draftData Json?`, `schema.prisma:308`). Estructura típica
(`ApplicationDraft.ts` + modelos):

```jsonc
{
  "membershipType": "ACTIVE",            // o "STUDENT"
  "personalInformation": {
    "documentType": "DNI", "documentNumber": "00000000",
    "names": "…", "fatherLastName": "…", "motherLastName": "…",
    "birthDate": "YYYY-MM-DD", "gender": "MALE|FEMALE",
    "phone": "9…", "primaryEmail": "a@b.com", "secondaryEmail": "…",
    "countryId": 1, "departmentId": 15, "provinceId": 1501, "districtId": 150101,
    "address": "…", "identityVerified": false,
    "photo": { "url": "…s3…", "name": "foto.jpg", "type": "image/jpeg" },
    "identityDocument": { "url": "…s3…", "name": "dni.pdf", "type": "application/pdf" }
  },
  "academicStudies": [ { "degreeId": 1, "universityId": 2, "specialtyId": 3, "cycle": "…", "…": "…" } ],
  "employmentInformation": { "companyTaxId": "…", "companyName": "…", "positionName": "…", "…": "…" },
  "endorsements": {
    "firstEndorsement": { "sponsorDocumentNumber": "…" },
    "secondEndorsement": { "sponsorDocumentNumber": "…" },
    "declarationAccepted": true,
    "declarationDocumentId": "…s3…"
  }
}
```

> Ejemplo sanitizado; no contiene datos personales reales.

### 3.5 Cómo se actualiza cada paso

Cada `onSave` de paso (`ApplicationView.tsx:183-229`) construye `newDraft = { ...draft, <sección> }` y llama
`api.updateDraft(trackingCode, { currentStep, draftData: newDraft })` → `PATCH /api/afiliaciones/postulacion/[trackingCode]`.
`ApplicationRepository.updateDraft` (`ApplicationRepository.ts:159-175`):
- `SELECT … FOR UPDATE` sobre la fila (línea 161).
- Valida `canEditApplication` (DRAFT/OBSERVED) (línea 163).
- **Mergea** el draft entrante sobre el existente (`{ ...current, ...dto.draftData }`, línea 166).
- Normaliza `employmentInformation` (línea 167-169).
- Re-valida unicidad de contacto (línea 170-171).
- `currentStep` sólo avanza si `status === "DRAFT"` (línea 172); actualiza `lastAccessAt`.

### 3.6 Qué ocurre al retroceder

`previousStep()` (`ApplicationView.tsx:262-264`) sólo decrementa `currentStep` (cliente). El `changeStep` (línea 266-268)
sólo permite volver a pasos en `completedSteps`. **No se modifica `currentStep` en servidor** al retroceder hasta el
próximo guardado (y en servidor `currentStep` sólo se escribe si `DRAFT`, y `updateCurrentStep` no bloquea retroceso:
`ApplicationRepository.ts:172` simplemente escribe `dto.currentStep`).

### 3.7 Qué ocurre al recargar

Si hay `trackingCode` en la URL, `initialize()` llama `api.getByTracking` (`ApplicationView.tsx:105`) →
`GET /api/afiliaciones/postulacion/[trackingCode]` → `GetApplicationByTrackingService` (requiere cookie de acceso) y
restaura `currentStep`, `completedSteps` (pasos < currentStep) y `draftData` (líneas 113-123).

### 3.8 Qué ocurre al cerrar y reabrir el navegador

La postulación vive en PostgreSQL y se re-accede con `trackingCode` **pero** la cookie de acceso (`iimp_application_access`)
tiene TTL 900 s y es `HttpOnly`. Al reabrir, si la cookie expiró, `GetApplicationByTrackingService` → `ApplicationAccessService.require`
devuelve `VERIFICATION_REQUIRED` (401) (`ApplicationAccessService.ts:10`), y el frontend (`ApplicationView.tsx:130`) muestra
el `flowError` redirigiendo a `/consulta` para re-verificar (OTP). No hay persistencia local del borrador en el cliente
(sin `localStorage`/`sessionStorage` para draftData).

### 3.9 Cómo se restaura el paso

`initialize()` (líneas 105-127): `setCurrentStep(response.currentStep)`, reconstruye `completedSteps` como `[1..currentStep-1]`
(líneas 115-119), `setDraft(response.draftData)` (línea 123) y muestra mensaje de bienvenida.

### 3.10 Control de acceso al borrador

- Al **crear**, la cookie `QUERY_COOKIE` se emite con `queryAuthorization.createAccess([applicationId])` (`route.ts:22`).
- `ApplicationAccessService.require(id, token)` (`ApplicationAccessService.ts:9-11`) exige `queryAuthorization.allowedIds(token).includes(id)`.
- `GET`/`PATCH`/`submit` re-emiten la cookie renovada (`renewApplicationAccessCookie`, `[trackingCode]/route.ts:34,73`).
- `GetApplicationByTrackingService` además exige `status === "DRAFT"` (`GetApplicationByTrackingService.ts:22`).

---

## FASE 4 — OTP completo

> Existen **dos** propósitos de OTP en este módulo (ver `VerificationContext` en `Verification.ts:2`):
> `RESUME_APPLICATION` (recuperación del propio expediente con `trackingCode`) y `APPLICATION_QUERY`
> (consulta/recuperación pública por documento). El enum Prisma `VerificationPurpose` es `START_APPLICATION |
> RESUME_APPLICATION | SUBMIT_APPLICATION` (`schema.prisma:1403-1407`) pero en la práctica el código sólo usa
> `RESUME_APPLICATION` y **distingue** `APPLICATION_QUERY` con un prefijo en el campo `code`
> (`VerificationRepository.ts:8-11`). **No hay un OTP de envío final distinto**: el submit usa la cookie de acceso (FASE 6).

### 4.1 Qué evento abre el modal

El `ExistingApplicationGate` se monta cuando `PersonalDataStep` recibe `response.hasApplication === true` y hace
`setLookup(response)` (`PersonalDataStep.tsx:837-838, 1099`), o desde `/consulta` (`ConsultaView.tsx:89`).
`ExistingApplicationGate` inicializa `phase = "CHANNEL"` (`ExistingApplicationGate.tsx:25`).

### 4.2 Información que recibe

El `challenge` (`ValidationResponseDTO`) con: `hasApplication`, `options` (cada una con `context` cifrado + `channels`),
`channels` y `context`. El `context` es un **challenge cifrado** (`queryAuthorization.create`, `QueryAuthorizationService.ts:43-46`,
AES-256-GCM con clave derivada de `getAuthSecret()`). El cliente no puede leer `applicationId` ni datos.

### 4.3 Cómo se determinan los canales disponibles

`resolveOtpChannelAvailability()` (`OtpChannelAvailability.ts:26-40`): combina feature flags (`OTP_WHATSAPP_ENABLED`,
`OTP_EMAIL_ENABLED`, `OTP_SMS_ENABLED`) con probes locales de configuración (`getWhatsAppConfig`, `getSmtpConfig`). SMS
se controla sólo por flag (credenciales vía cadena por defecto de AWS). `destinationChannels` (`Verification.ts:34-50`)
construye los canales **por aplicación** con destinos enmascarados (WhatsApp+SMS si hay teléfono, Email si hay correo).

### 4.4 Cómo se muestran WhatsApp, SMS y correo

`VerificationChannelModal` (`VerificationModals.tsx:23-48`) renderiza un botón por canal con icono y destino enmascarado.
Labels en `VerificationModals.tsx:13`. Si `channels.length === 0` muestra "No hay medios de contacto registrados" (línea 40).

### 4.5 Cómo se selecciona un canal

`ExistingApplicationGate` guarda `channel` (default el primer canal de la primera opción, `ExistingApplicationGate.tsx:24`)
y `onChannel` lo actualiza (`VerificationChannelModal` línea 35 → `ExistingApplicationGate.tsx:70`).

### 4.6 Cómo se obtiene el destinatario

El destinatario **no** lo envía el cliente. En `send`, `queryApi.send(context, channel)` (`QueryApi.ts:23`) manda
`{ purpose: "APPLICATION_QUERY", context, channel }`. `parseOtpRequest` (`OtpRequest.ts:12-29`) resuelve el challenge
con `queryAuthorization.resolveChallenge(context)` y lo convierte en `{ kind: "application", applicationId }` (o `document`).
`OtpRecoveryService.resolveForSend` (`OtpRecoveryService.ts:43-50`) obtiene la aplicación server-side y valida que el canal
tenga destino disponible.

### 4.7 Cómo se genera el OTP

`generateAndSendOtp` (`OtpRecoveryService.ts:75`): `code = randomInt(100000, 1000000).toString()` (6 dígitos).
`destination = (channel === "EMAIL" ? app.email : app.phone).trim()` (línea 76).

### 4.8 Dónde se almacena

`VerificationRepository.reserve` (`VerificationRepository.ts:36-45`): dentro de transacción con `FOR UPDATE` sobre la
aplicación, crea un `VerificationCode` con `{ applicationId, channel, destination, code, purpose: "RESUME_APPLICATION",
expiresAt: now + OTP_TTL_MS }`. Para `APPLICATION_QUERY` el `code` se guarda con prefijo `APPLICATION_QUERY:` (`storedCode`, línea 11).
El `code` se almacena en texto plano (columna `VerificationCode.code String`, `schema.prisma:447`) — **no** se hashea (a
diferencia de PERUMIN, ver FASE 8). Nota: el enum `VerificationPurpose` no incluye `APPLICATION_QUERY`; se simula con el prefijo.

### 4.9 Cómo se envía realmente

`OtpRecoveryService.ts:88-163`:
- `EMAIL` → `MailService.sendMail` (SMTP nodemailer, plantilla HTML; asunto distinto para `APPLICATION_QUERY`).
- `SMS` → `SmsService.sendSms` (AWS SNS, `AWS.SNS.SMS.SMSType = Transactional`, SenderID `IIMP`).
- `WHATSAPP` → `WhatsAppService.sendOtp` (Meta Graph API, plantilla `iimp_codigo_token`, `es_PE`).

### 4.10 Qué ocurre si falla el proveedor

En `generateAndSendOtp` (`OtpRecoveryService.ts:164-168`): `invalidate(otp.id)` (marca `verifiedAt` para anular) y lanza
`VerificationError("No pudimos enviar el código por este medio.")`.
En `send-otp/route.ts`:
- Para `APPLICATION_QUERY` el error **se traga** y se devuelve la respuesta genérica
  "Si el canal seleccionado está disponible para tu registro, recibirás un código…" (líneas 50-58) — anti-enumeración.
- Para `RESUME_APPLICATION` (trackingCode) devuelve 400 con el mensaje de error (líneas 60-65).

### 4.11 Cómo funciona el temporizador

`OtpVerificationModal` (`VerificationModals.tsx:50-60`): `remaining` arranca en `OTP_COOLDOWN_SECONDS = 60`
(`Verification.ts:6`) y un `setInterval` lo decrementa. El botón "Reenviar" queda deshabilitado mientras `remaining > 0`.

### 4.12 Cómo funciona el reenvío

`ExistingApplicationGate.send` (`ExistingApplicationGate.tsx:62`) re-ejecuta `queryApi.send` y resetea `sentAt`.
En servidor, `reserve` invalida códigos previos pendientes del mismo `purpose` y valida cooldown:
`if (recent[0] && now - recent[0].createdAt < OTP_COOLDOWN_SECONDS*1000) throw "Espera …"` (`VerificationRepository.ts:42`).

### 4.13 Cuándo expira el código

`OTP_TTL_MS = 15 * 60 * 1000` (15 min) (`Verification.ts:7`), aplicado a `expiresAt` en `reserve` (línea 44) y chequeado
en `consume` (`VerificationRepository.ts:57`: `if (otp.expiresAt <= new Date()) return "El código ha expirado…"`).

### 4.14 Cuántos intentos permite

`OTP_MAX_ATTEMPTS = 3` (`Verification.ts:8`). En `consume` (`VerificationRepository.ts:58`) si `attempts >= 3` → error.
En `reserve` (línea 41) bloquea nueva reserva si algún OTP reciente del mismo propósito tiene `attempts >= 3`, o si hay ≥5 OTPs recientes.

### 4.15 Cómo se verifica

`verify` (`ExistingApplicationGate.tsx:63`) → `queryApi.verify(context, code)` → `POST /api/afiliaciones/postulacion/verify-otp`.
`parseOtpRequest(action="verify")` valida `code` 6 dígitos (`OtpRequest.ts:15`). `OtpRecoveryService.verifyOtp`
(`OtpRecoveryService.ts:172-178`): `resolveForVerify` → `repository.consume`.

### 4.16 Cómo se evita reutilizarlo

`consume` (`VerificationRepository.ts:52-68`) en transacción con `FOR UPDATE`: selecciona el OTP `verifiedAt: null` más
reciente, valida expiración/attempts/code, y en éxito `verifiedAt = now`. Un código verificado no puede consumirse de nuevo.
`verify-otp/route.ts:20` sólo concede cookie cuando `purpose === "APPLICATION_QUERY"`.

### 4.17 Qué ocurre tras una verificación exitosa

`verifyOtp` devuelve `{ applicationId, channel, destination }` (proof). `verify-otp/route.ts:21` llama
`ApplicationAccessService.grantVerified(applicationId, proof)` que:
- Carga la app y sus candidatas por documento (`ApplicationAccessService.ts:13-16`).
- Autoriza **sólo** las aplicaciones que comparten el destino realmente verificado (línea 18).
- Retorna `queryAuthorization.createAccess(ids, applicationId)` (JWT).

`ExistingApplicationGate.verify` luego llama `loadApplications()` → `GET /api/consulta/applications` →
`ApplicationAccessService.list` (resúmenes autorizados). Se muestra `NOTICE` o se navega.

### 4.18 Qué cookie o autorización se concede

`QUERY_COOKIE = "iimp_application_access"` (`QueryAuthorizationService.ts:7`). Atributos (`verify-otp/route.ts:22`):
`httpOnly: true`, `secure: NODE_ENV === "production"`, `sameSite: "strict"`, `path: "/api"`, `maxAge: 15*60`.
Es un **JWT HS256** con `{ applicationId, applicationIds, purpose: "QUERY_ACCESS" }`, `expiresIn: 900`,
`audience: "iimp-consulta"` (`QueryAuthorizationService.ts:50-53`).

---

## FASE 5 — Recuperación de postulaciones (caso completo)

Caso: el usuario abandonó en un paso intermedio, vuelve otro día.

### Secuencia verificada

1. **Pantalla de inicio**: `/postulacion/asociado` (o `/estudiante`) sin `trackingCode`, o directamente `/consulta`.
   - Desde el wizard: el usuario vuelve a escribir su DNI y pulsa la lupa.
   - Desde `/consulta`: `ConsultaView` → `ConsultationForm` → `useConsulta.handleConsult` → `queryApi.lookup` → `POST /api/consulta/verification` (`QueryApi.ts:22`, `verification/route.ts`).
2. **Documento solicitado**: `documentType` + `documentNumber` (formulario).
3. **Lookup**:
   - Flujo wizard: `validate-document` → `ApplicationLookupService.lookup` → `membership_applications` por documento.
   - Flujo consulta pública: `QueryVerificationService.lookup` (`QueryVerificationService.ts:13-27`) — **respuesta byte-idéntica** con `requiresVerification: true`, `context` (challenge de documento cifrado), `channels` genéricos.
4. **Challenge**: cada opción lleva `context` cifrado (`queryAuthorization.create` / `createDocumentChallenge`).
5. **Canales disponibles**: enmascarados (`destinationChannels`) o genéricos (`genericChannels`).
6. **OTP**: `POST /send-otp` con `purpose: APPLICATION_QUERY` + `context` + `channel` → `OtpRecoveryService.generateAndSendOtp`.
7. **Verificación**: `POST /verify-otp` → `consume` → `grantVerified`.
8. **Cookie**: `iimp_application_access` con `applicationIds` autorizados.
9. **Consulta del expediente**: `GET /api/consulta/applications` → `ApplicationAccessService.list` (resúmenes + `recoveryUrl`).
10. **Restauración de draftData/currentStep**: navegar a `recoveryUrl` (`/postulacion/{tipo}?trackingCode=…`) →
    `ApplicationView.initialize` → `GET /postulacion/[trackingCode]` → `GetApplicationByTrackingService` (exige cookie y `DRAFT`).
11. **Recuperación de adjuntos**: las referencias S3 viven en `draftData` (`photo.url`, `identityDocument.url`,
    `declarationDocumentId`). El frontend las convierte a URL firmada con `getSecureFileUrl` → `GET /postulacion/file?url=…`
    (`PersonalDataStep.tsx:668-707`, `ApplicationApi.ts:136-143`). El `GET /file` re-emite cookie renovada.

### Casos límite

- **Múltiples coincidencias**: se agrupan por contacto y el usuario elige un "medio registrado"; tras OTP, `grantVerified`
  autoriza las candidatas que comparten ese contacto (no todas).
- **Contactos antiguos**: si el contacto verificado ya no coincide con la aplicación objetivo, `grantVerified` lanza
  `VERIFICATION_REQUIRED` ("El contacto registrado cambió…") (`ApplicationAccessService.ts:19`).
- **OTP incorrecto**: `consume` incrementa `attempts` y devuelve "El código ingresado no es correcto." (`VerificationRepository.ts:59-61`).
- **Sesión expirada**: cookie expirada/ausente → `allowedIds` = `[]` → `require` devuelve 401 `VERIFICATION_REQUIRED`
  (`QueryAuthorizationService.ts:89-92`, `ApplicationAccessService.ts:10`). El frontend redirige a `/consulta` para re-verificar.

---

## FASE 6 — Envío final de postulación

### 6.1 Validaciones de todos los pasos

`DeclarationStep.submit` (último paso) llama `onFinalSubmit` (`DeclarationStep.tsx:179-181` → `ApplicationView.submitFinalApplication`
líneas 231-245 → `api.submit(trackingCode)`). El servidor valida con `ApplicationValidator` (`SubmitApplicationService.ts:28-29`,
`ApplicationValidator.ts:22-41`): personal, académica, empleo+avales (sólo ACTIVE), declaración (ACTIVE y STUDENT).
Errores → `ValidationException` → 422 `{ success: false, errors }` (`submit/route.ts:48-58`).

### 6.2 Validaciones de archivos

Los archivos ya se validaron al subir (tipo MIME real + 10 MB en `upload/route.ts:11-42`). En el submit se re-verifican
reglas de negocio y unicidad de contacto (`validateBusinessRules`, `ApplicationRepository.ts:251-300`) y en
`persistApprovals` se valida que los avales sigan hábiles (`ApplicationRepository.ts:598-603`).

### 6.3 OTP final

**No existe OTP de envío.** El submit se autoriza con la cookie de acceso existente (`submit/route.ts:34`,
`SubmitApplicationService.ts:25`). Distinto de cualquier proceso posterior de evaluación/aprobación.

### 6.4 Endpoint de envío

`POST /api/afiliaciones/postulacion/[trackingCode]/submit` (`[trackingCode]/submit/route.ts`).

### 6.5 Servicio que procesa

`SubmitApplicationService.execute` (`SubmitApplicationService.ts:23-85`): `findApplication` → `require` (acceso) →
`ensureDraft` → `getDraft` → `validateDraft` → `repository.submitApplication`.

### 6.6 Transacción PostgreSQL

`ApplicationRepository.submitApplication` (`ApplicationRepository.ts:177-205`) corre `prisma.$transaction`, con
`SELECT … FOR UPDATE` sobre `membership_applications` (línea 179).

### 6.7 Creación o actualización de Person

`upsertPerson` (`ApplicationRepository.ts:354-412`): busca `person` por `(documentType, documentNumber)`; si existe lo
**actualiza** (nombres, apellidos, nacimiento, género); si no, lo **crea**.

### 6.8 Contactos y direcciones

- Dirección: `persistPrimaryAddress` (`ApplicationRepository.ts:414-522`) valida país/departamento/provincia/distrito
  activos y crea/actualiza `address` con `isPrimary: true` y `addressType code HOME`.
- Contactos (`PersonContact`): **NO se persisten en el submit** — el módulo guarda `email`/`phone` en la propia
  `MembershipApplication` y en `person` no hay escritura de `PersonContact` en `submitApplication`. (Verificable: `submitApplication`
  no llama a `personContact`; sólo `person`, `address`, `academicInfo`, `employmentInfo`, `membershipApproval`,
  `applicationDocument`, `membershipValidation`.) El `personId` se asigna a la aplicación.

### 6.9 Documentos

`persistDocuments` (`ApplicationRepository.ts:614-690`) borra y recrea `applicationDocument` para:
`ID_DOCUMENT` (identidad), `OTHER` (foto), `SWORN_DECLARATION` (declaración firmada), `OTHER` (constancia universitaria).
`sizeBytes: BigInt(0)` (no se calcula tamaño real en este flujo).

### 6.10 Cambio de estado

`completeApplication` (`ApplicationRepository.ts:692-709`): `status: PENDING`, `submittedAt: now()`, `personId`.

### 6.11 Historial

`persistInitialValidations` (`ApplicationRepository.ts:226-249`): por cada `MembershipDepartment` activo/requerido crea un
`membershipValidation` con `status: PENDING` (colas de trabajo por área). (El `MembershipHistory` de cambio de estado
`DRAFT → PENDING` **no** se inserta en `submitApplication` — `NO VERIFICADO` que exista un registro de historial en el submit;
el modelo `MembershipHistory` existe pero el submit no lo escribe.)

### 6.12 Notificaciones y correos

`SubmitApplicationService.ts:36-82` (todas no-bloqueantes, `try/catch`):
1. `applicationNotificationEvents.notifyNewApplication(id)` (notificaciones internas por área).
2. Recupera la Declaración Jurada firmada desde S3 (`findSwornDeclaration` + `S3StorageService.getObjectBuffer`).
3. `NotifyApplicantService.execute` (correo de confirmación al postulante con la DJ adjunta).
4. Si ACTIVE: `NotifySponsorsService.execute` (correo a los avales con la DJ).

### 6.13 Respuesta al frontend

`submit/route.ts:36-44` → `200 { success: true, data: application }` (la aplicación ya con estado `PENDING`).

### 6.14 Pantalla de confirmación

`ApplicationView.submitFinalApplication` pone `isSubmitted = true` (`ApplicationView.tsx:238`) y dispara confeti
(líneas 250-252). El render de éxito (`ApplicationView.tsx:353-523`) muestra "Postulación Enviada con Éxito".

### 6.15 Qué ocurre ante errores parciales

- Falla de validación → 422 (antes de la transacción, sin escrituras).
- Falla de negocio (duplicado, contacto, email) → `ApplicationFlowError` (409) dentro de la transacción → rollback.
- Falla de notificaciones → se registra `console.error` y **no** revierte el submit (líneas 37-40, 66-68, 79-81).
- La transacción de persistencia es atómica; las notificaciones son fuera de transacción y no-bloqueantes.

---

## FASE 7 — Mapa de base de datos

### 7.1 Relaciones clave (Prisma, `prisma/schema.prisma`)

```
Person (persons) 1 ──── N MembershipApplication (membership_applications)   [personId?]
Person 1 ──── N PersonContact (person_contacts)      [personId, cascade]
Person 1 ──── N Address (person_addresses)           [personId, cascade]
Person 1 ──── N AcademicInfo (professional_academics) [personId, cascade]
Person 1 ──── N EmploymentInfo (professional_employment) [personId, cascade]

MembershipApplication 1 ─ N VerificationCode          [applicationId]  (no cascade en el modelo)
MembershipApplication 1 ─ N ApplicationDocument       [applicationId, cascade]
MembershipApplication 1 ─ N MembershipHistory         [applicationId, cascade]
MembershipApplication 1 ─ N MembershipApproval        [applicationId, cascade] + Person(sponsor)
MembershipApplication 1 ─ N MembershipValidation      [applicationId, cascade] + MembershipDepartment
MembershipApplication 1 ─ N MembershipObservation     [applicationId, cascade]
MembershipApplication 1 ─ N Payment                   [applicationId]

MembershipValidation 1 ─ N MembershipValidationHistory [validationId, cascade]

Address N ─ 1 AddressType (catalog_address_types)
Address N ─ 1 Country? / District?
Person N ─ 1 Country? (nationality)
```

### 7.2 Tablas/columnas/índices/FKs/estados relevantes

**MembershipApplication** (`schema.prisma:277-359`) — `membership_applications`
- `id` (PK auto), `applicationCode` (unique), `trackingCode` (unique), `personId?` (FK), `documentType` (enum `DocumentType`), `documentNumber`, `email`, `phone`, `affiliateType` (enum `AffiliateType: ACTIVE|STUDENT`), `status` (enum `ApplicationStatus`, default `DRAFT`), `currentStep` (default 1), `draftData Json?`, `correspondencePreference?`, `submittedAt?`, `verifiedAt?`, `lastAccessAt?`, `expiresAt?`, timestamps, `deletedAt?`.
- Índices: `documentNumber`, `[documentNumber,status]`, `email`, `status`, `personId`, `[personId,status]`, `applicationCode`, `trackingCode` (líneas 350-357).

**VerificationCode** (`schema.prisma:436-455`) — sin `@@map` (tabla `verificationcode` por defecto)
- `id`, `applicationId` (FK), `purpose` (enum `VerificationPurpose`), `channel` (enum `VerificationChannel`), `destination`, `code`, `expiresAt`, `verifiedAt?`, `attempts` (default 0), `createdAt`. **Sin índice declarado** más allá de la FK.

**Person** (`schema.prisma:201-233`) — `persons`
- `id`, `documentType`, `documentNumber`, `firstName`, `paternalLastName`, `maternalLastName?`, `gender?`, `civilStatus?`, `birthDate?`, `birthPlace?`, `nationalityId?`, timestamps, `deletedAt?`.
- `@@unique([documentType, documentNumber])`; índices `documentNumber`, `nationalityId`, `[paternalLastName,maternalLastName,firstName]`.

**PersonContact** (`schema.prisma:235-249`) — `person_contacts`: `personId`, `phoneType` (enum `PhoneType`, default `MOBILE`), `phoneNumber`, `email?`, `isPrimary` (default false).

**Address** (`schema.prisma:251-275`) — `person_addresses`: `personId`, `countryId?`, `districtId?`, `addressTypeId`, `street`, `reference?`, `zipCode?`, `foreignRegion?`, `foreignCity?`, `isPrimary`.

**ApplicationDocument** (`schema.prisma:457-481`) — `membership_documents`: `id` (uuid), `applicationId`, `category` (enum `DocumentCategory`), `fileUrl`, `fileName`, `mimeType`, `sizeBytes` (BigInt), `aiValidationStatus`, etc.

**MembershipHistory** (`schema.prisma:483-496`) — `membership_history`: `applicationId`, `previousStatus`, `newStatus`, `changedById?`, `changeReason?`, `createdAt`.

**Enums de estado**: `ApplicationStatus` (`schema.prisma:1178-1187`), `ValidationStatus` (1215), `DocumentCategory` (1241), `ObservationStatus` (1251), `VerificationChannel` (1397), `VerificationPurpose` (1403).

### 7.3 Prisma vs restricciones en migraciones

`VerificationCode` no define índice explícito ni `onDelete` para `application` (sin `cascade` declarado en el modelo);
el `MembershipApplication` declara `verificationCodes VerificationCode[]`. Cualquier índice adicional en `verification_code`
(por ejemplo `[applicationId]`) vendría de migraciones SQL — `NO VERIFICADO` en este análisis (no se revisaron las
carpetas `prisma/migrations`).

---

## FASE 8 — Comparación con PERUMIN 38

### 8.1 Matriz de equivalencias y brechas

| Comportamiento Afiliaciones | Archivo/Función (Afiliaciones) | Equivalente PERUMIN | Brecha | Recomendación |
|---|---|---|---|---|
| Búsqueda documental (lupa) | `PersonalDataStep.handleSearchDocument` → `validateDocument` | `PersonalDataStep.search()` → `/api/registration/validate-document` → `DocumentLookupService` | PERUMIN sólo consulta RENIEC para DNI; no hace lookup de drafts | Antes de RENIEC, hacer lookup de draft normalizado por edición (servicio privado) |
| Detección de postulaciones existentes | `ApplicationLookupService` + `ApplicationLookupRepository` | `RegistrationDraftLookupService.findRecoverable` (existe, **no cableado**) | Servicio de lookup existe pero no se llama desde ninguna ruta | Conectar lookup a un endpoint anti-enumeración |
| Challenge opaco anti-enumeración | `QueryAuthorizationService.createDocumentChallenge` / `QueryVerificationService` | No existe | No hay challenge opaco | Implementar challenge cifrado por documento |
| Exposición de existencia (wizard) | `validate-document` devuelve `hasApplication` | No aplica (no hay lookup) | — | No replicar `hasApplication` en PERUMIN; usar respuesta uniforme |
| OTP send/verify | `send-otp` / `verify-otp` + `OtpRecoveryService` | `RegistrationOtpChallengeService` + `Email/Sms/WhatsAppOtpSender` (existen, **no cableados**) | No hay rutas `api/registration/otp/*`; senders y challenge sin integrar | Implementar rutas OTP tras aprobar proveedor |
| Almacenamiento OTP | `VerificationCode` (code en claro) | `RegistrationOtpChallenge` (codeHash HMAC) | PERUMIN es más seguro (hash + pepper); Afiliaciones guarda code en claro | Mantener hash en PERUMIN |
| Canales disponibles | `OtpChannelAvailability.resolveOtpChannelAvailability` | `OtpChannelAvailability.resolveOtpChannelAvailability` | Similar (flags + config); PERUMIN exige pepper ≥32 | Alinear flags |
| Modal OTP | `VerificationChannelModal` + `OtpVerificationModal` | `RegistrationOtpModal` (dev-only, "no se envía código") | Modal PERUMIN no conectado, marca canales "pendiente" | Conectar modal a flujo real |
| Cookie de acceso | `QUERY_COOKIE` (JWT, TTL 900s) | `perumin38_draft_access` (hash token, TTL 14 días) | PERUMIN usa token opaco + hash, más simple y de mayor duración | Mantener modelo PERUMIN |
| Guardado de borrador | `draftData Json` en `MembershipApplication` + `UpdateDraftService` | `personalData Json` en `RegistrationDraft` + `RegistrationDraftService` | PERUMIN sólo persiste `personal` + `currentStep`; sin pasos 2/3 completos | Persistir billing/pago cuando se defina |
| Autoguardado | manual (botón Guardar y Continuar por paso) | debounce 600 ms en `RegistrationWizard` | PERUMIN autoguarda; Afiliaciones guarda por acción | Mantener autoguardado PERUMIN |
| Restauración cross-device | vía trackingCode + OTP + cookie | No existe (sólo `sessionStorage` local) | PERUMIN no recupera entre navegadores | Implementar recuperación OTP |
| Almacenamiento de archivos | S3 (`upload/route.ts`) | Filesystem local (`draft/file/route.ts`) | PERUMIN usa disco local | Migrar a S3 o aprobar almacenamiento |
| Finalización | `SubmitApplicationService` (transacción + Person/Address/Docs + PENDING) | `PaymentStep` (sólo validación demo, sin envío real) | PERUMIN no tiene envío/pago final | Definir flujo de pago/confirmación |

### 8.2 Separación por funcionalidad

**Inscripción nueva**
- Afiliaciones: `start` → `StartApplicationService` → `createDraftIfAllowed` (INSERT + cookie). 2 tipos (ACTIVE/STUDENT).
- PERUMIN: `POST /api/registration/draft` → `createOrReuse` (INSERT + cookie). Credencial por catálogo.
- Brecha: PERUMIN no valida unicidad de documento/contacto al crear (no hay `blocksNewApplication` ni `assertContactUnique`).

**Guardado de borrador**
- Afiliaciones: `updateDraft` por paso (merge de secciones en `draftData`), `currentStep` sólo si DRAFT.
- PERUMIN: `updatePersonal` (normaliza documento/correo/teléfono) + `updateCurrentStep` (transición secuencial, retroceso libre).
- Brecha: PERUMIN no persiste los pasos 2/3 completos (billing/pago) en servidor.

**Recuperación de borrador**
- Afiliaciones: lookup → challenge → OTP → cookie → `getByTracking` → restaura.
- PERUMIN: `RegistrationDraftLookupService` existe pero sin ruta; sin OTP ni cookie de recuperación; sólo `sessionStorage`.
- Brecha: **funcionalidad completa ausente** en PERUMIN.

**OTP**
- Afiliaciones: implementado (send/verify + proveedores SMTP/SNS/Meta).
- PERUMIN: infraestructura de challenge + senders **sin conectar**; modal dev-only.
- Brecha: **sin endpoints**, sin envío real, sin verificación; PERUMIN ya tiene modelo de datos más seguro (hash).

**Finalización**
- Afiliaciones: submit transaccional, materializa `Person`/`Address`/documentos/validaciones, estado `PENDING`, correos.
- PERUMIN: `PaymentStep` sólo muestra resumen y `demoCompleted`; sin envío/pago/persistencia de expediente.
- Brecha: **funcionalidad completa ausente** (pago y confirmación dependen de aprobación de pasarela).

---

## FASE 9 — Entregable

Los diagramas, tablas y recomendación de implementación por fases se listan a continuación. Evidencia con rutas y
números de línea se incluye en cada FASE (1-8) más arriba.

### 9.1 Diagrama de inicio a envío

```mermaid
sequenceDiagram
  participant U as Usuario
  participant V as ApplicationView
  participant P as PersonalDataStep
  participant API as ApplicationApi
  participant R as Route Handlers
  participant S as Services
  participant DB as PostgreSQL

  U->>V: /postulacion/{asociado|estudiante}
  U->>P: escribe DNI + lupa
  P->>API: validateDocument(docType, docNumber, tipo)
  API->>R: POST /validate-document
  R->>S: ValidateDocumentService
  S->>DB: ApplicationLookupRepository.find (membership_applications)
  alt hasApplication
    S-->>P: { hasApplication:true, options(channels enmascarados) }
    P->>P: ExistingApplicationGate (OTP, ver FASE 5)
  else no application + DNI
    S->>S: ApisNetPeService.getDni (RENIEC)
    S-->>P: { hasApplication:false, person }
  end
  P->>API: start({docType,docNumber,email,phone,tipo})
  API->>R: POST /postulacion
  R->>S: StartApplicationService → createDraftIfAllowed (INSERT DRAFT) + cookie
  R-->>API: 201 application
  P->>API: uploadFile(photo/dni)
  P->>API: updateDraft({currentStep, draftData})
  Note over V,P: pasos 2..N guardan igual (updateDraft)
  P->>API: submit(trackingCode)
  API->>R: POST /[trackingCode]/submit
  R->>S: SubmitApplicationService → submitApplication (transacción)
  S->>DB: upsert Person, Address, Docs, Approvals, Validations, status=PENDING
  S-->>V: 200 { success, data }
  V-->>U: pantalla de éxito
```

### 9.2 Diagrama de recuperación

```mermaid
sequenceDiagram
  participant U as Usuario
  participant G as ExistingApplicationGate / Consulta
  participant API as queryApi
  participant R as Routes
  participant S as OtpRecovery/QueryVerification/ApplicationAccess
  participant DB as PostgreSQL

  U->>G: DNI + lupa (o /consulta)
  G->>R: validate-document | /consulta/verification
  R->>S: lookup → challenge(s) + canales enmascarados
  R-->>G: { hasApplication, options, channels }
  U->>G: elige canal
  G->>R: POST /send-otp { purpose:APPLICATION_QUERY, context, channel }
  R->>S: OtpRecoveryService.generateAndSendOtp (resolve challenge server-side)
  S->>DB: VerificationCode (reserve, code+TTL)
  S->>S: MailService|SmsService|WhatsAppService
  S-->>U: código por el canal
  U->>G: ingresa código
  G->>R: POST /verify-otp { purpose, context, code }
  R->>S: verifyOtp → consume → grantVerified → cookie (JWT)
  R-->>G: 200
  G->>R: GET /consulta/applications (cookie)
  R-->>G: resúmenes autorizados + recoveryUrl
  G->>G: navigate → /postulacion/{tipo}?trackingCode=…
  G->>R: GET /postulacion/[trackingCode] (cookie)
  R->>S: GetApplicationByTrackingService (require + DRAFT)
  R-->>G: application (draftData + currentStep) → restaura
```

### 9.3 Diagrama de secuencia OTP

```mermaid
sequenceDiagram
  participant C as Cliente (gate/modal)
  participant SR as send-otp route
  participant VR as verify-otp route
  participant O as OtpRecoveryService
  participant Repo as VerificationRepository
  participant Prov as Mail/SMS/WhatsApp

  C->>SR: POST send-otp (purpose/context/trackingCode + channel)
  SR->>SR: rate-limit (IP 10/15min, identity 5/15min)
  SR->>O: generateAndSendOtp(identifier, channel, purpose)
  O->>O: resolveForSend (decoy → return, no disclose)
  O->>O: code = randomInt(6)
  O->>Repo: reserve (FOR UPDATE; cooldown 60s; max 5/3 attempts; TTL 15min)
  O->>Prov: send (EMAIL=SMTP, SMS=SNS, WHATSAPP=Meta)
  alt provider fail
    O->>Repo: invalidate(otp.id)
    O-->>SR: VerificationError
    SR-->>C: (query) genérico | (resume) 400
  else ok
    SR-->>C: { success, cooldownSeconds:60 }
  end
  C->>VR: POST verify-otp (code)
  VR->>O: verifyOtp
  O->>Repo: consume (FOR UPDATE; TTL/attempts/code)
  alt valid
    Repo-->>O: { channel, destination }
    O-->>VR: { applicationId, proof }
    VR->>VR: (query) grantVerified → set cookie
    VR-->>C: 200 { success:true }
  else invalid/expired/max
    O-->>VR: VerificationError
    VR-->>C: 400 { message }
  end
```

### 9.4 Diagrama de relaciones Prisma

```mermaid
erDiagram
  PERSON ||--o{ MEMBERSHIP_APPLICATION : "personId?"
  PERSON ||--o{ PERSON_CONTACT : "personId"
  PERSON ||--o{ ADDRESS : "personId"
  PERSON ||--o{ ACADEMIC_INFO : "personId"
  PERSON ||--o{ EMPLOYMENT_INFO : "personId"
  MEMBERSHIP_APPLICATION ||--o{ VERIFICATION_CODE : "applicationId"
  MEMBERSHIP_APPLICATION ||--o{ APPLICATION_DOCUMENT : "applicationId"
  MEMBERSHIP_APPLICATION ||--o{ MEMBERSHIP_HISTORY : "applicationId"
  MEMBERSHIP_APPLICATION ||--o{ MEMBERSHIP_APPROVAL : "applicationId"
  MEMBERSHIP_APPLICATION ||--o{ MEMBERSHIP_VALIDATION : "applicationId"
  MEMBERSHIP_APPLICATION ||--o{ MEMBERSHIP_OBSERVATION : "applicationId"
  MEMBERSHIP_APPLICATION ||--o{ PAYMENT : "applicationId"
  MEMBERSHIP_VALIDATION ||--o{ MEMBERSHIP_VALIDATION_HISTORY : "validationId"
  ADDRESS }o--|| ADDRESS_TYPE : "addressTypeId"
  PERSON }o--|| COUNTRY : "nationalityId?"
  MEMBERSHIP_APPROVAL }o--|| PERSON : "sponsorPersonId"
```

### 9.5 Tabla de endpoints y contratos

| Método/Endpoint | Body | Respuesta OK | Errores | Auth |
|---|---|---|---|---|
| `POST /api/afiliaciones/postulacion/validate-document` | `{documentType, documentNumber, affiliateType?}` | `ValidationResponseDTO` | 400 (VerificationError), 429, 500 | none (rate-limit IP) |
| `POST /api/afiliaciones/postulacion` | `{documentType, documentNumber, email, phone, affiliateType}` | 201 `Application` + cookie | 400/401/409 | cookie opcional (acumula acceso) |
| `GET /api/afiliaciones/postulacion/[trackingCode]` | — | `Application` | 401/409/500 | cookie (require) |
| `PATCH /api/afiliaciones/postulacion/[trackingCode]` | `{currentStep, draftData}` | `Application` | 401/409/422 | cookie (require) |
| `POST /api/afiliaciones/postulacion/[trackingCode]/submit` | — | 200 `{success,data}` | 401/409/422 | cookie (require) |
| `POST /api/afiliaciones/postulacion/send-otp` | `{purpose?,context?,trackingCode?,channel?}` | `{success,message,cooldownSeconds}` | 400/429 | rate-limit IP+identity |
| `POST /api/afiliaciones/postulacion/verify-otp` | `{purpose?,context?,trackingCode?,code}` | `{success,message}` + cookie (query) | 400/401/409 | none (consume OTP) |
| `POST /api/afiliaciones/postulacion/upload` | `FormData(file,folder)` | `{success,data:{url,name,type}}` | 400/401/413/415 | cookie (require) |
| `GET /api/afiliaciones/postulacion/file?url=` | — | `{success,data:{url}}` | error | cookie |
| `POST /api/consulta/verification` | `{documentType, documentNumber}` | `ValidationResponseDTO` (byte-idéntico) | 400/429 | rate-limit IP+identity |
| `GET /api/consulta/applications` | — | `AuthorizedApplicationSummary[]` | 401 | cookie (require) |

### 9.6 Tabla de cookies y autorizaciones

| Cookie | Emitida por | Valor | Atributos | TTL | Uso |
|---|---|---|---|---|---|
| `iimp_application_access` | `POST /postulacion`, `POST /verify-otp`, renovada en GET/PATCH/upload/file | JWT HS256 `{applicationId, applicationIds, purpose:"QUERY_ACCESS"}` | HttpOnly, Secure(prod), SameSite=Strict, Path=/api | 900 s (sliding) | acceso a postulación |
| (challenge) | no es cookie, va en `context` del body | AES-256-GCM `{kind, …, expiresAt}` | — | 15 min | identidad opaca del challenge |

### 9.7 Tabla de estados y transiciones

| Estado | Puede editarse (updateDraft) | Puede enviarse (submit) | Bloquea nueva postulación | Acción en gate |
|---|---|---|---|---|
| `DRAFT` | sí | sí | sí | `DRAFT_RECOVERY` (continuar) |
| `PENDING` | no | no | sí | `VIEW_STATUS` |
| `UNDER_EVALUACION` | no | no | sí | `VIEW_STATUS` |
| `OBSERVED` | sí (sólo campos observados) | no | sí | `REVIEW_OBSERVATIONS` |
| `RESOLVED` | no | no | sí | `VIEW_STATUS` |
| `READY_FOR_PAYMENT` | no | no | sí | `CONTINUE_PAYMENT` |
| `COMPLETED` | no | no | sí | `COMPLETED` |
| `REJECTED` | no | no | **no** (permite nueva) | `VIEW_REJECTION` / `START_NEW_APPLICATION` |

### 9.8 Ejemplos de payloads sanitizados

`POST /validate-document` (sin postulación previa, DNI):
```json
{ "documentType": "DNI", "documentNumber": "00000000", "affiliateType": "ACTIVE" }
```
Respuesta (RENIEC):
```json
{ "hasApplication": false, "requiresVerification": false, "channels": [], "person": { "firstName": "Nombre", "paternalLastName": "Paterno", "maternalLastName": "Materno" } }
```
`POST /postulacion`:
```json
{ "documentType": "DNI", "documentNumber": "00000000", "email": "a@example.com", "phone": "999999999", "affiliateType": "ACTIVE" }
```
`PATCH /[trackingCode]`:
```json
{ "currentStep": 1, "draftData": { "membershipType": "ACTIVE", "personalInformation": { "documentType": "DNI", "documentNumber": "00000000", "names": "…", "fatherLastName": "…", "motherLastName": "…", "birthDate": "1990-01-01", "gender": "MALE", "phone": "999999999", "primaryEmail": "a@example.com", "countryId": 1, "departmentId": 15, "provinceId": 1501, "districtId": 150101, "address": "…", "identityVerified": false, "photo": { "url": "…", "name": "foto.jpg", "type": "image/jpeg" }, "identityDocument": { "url": "…", "name": "dni.pdf", "type": "application/pdf" } } } }
```

### 9.9 Casos de error y recuperación

| Caso | Comportamiento verificado |
|---|---|
| RENIEC caído | `getDni` → null → captura manual (FASE 1.10) |
| RENIEC 429/rate-limit | frontend muestra error genérico, no habilita formulario (FASE 1.11) |
| Ya existe postulación | gate con estados enmascarados, no se pre-rellena (FASE 2) |
| Contacto cambió | `grantVerified` → 401 `VERIFICATION_REQUIRED` (FASE 5) |
| OTP incorrecto ×3 | `attempts` alcanza máx; nuevo envío bloqueado (FASE 4.14) |
| Proveedor OTP falla | query: respuesta genérica; resume: 400 (FASE 4.10) |
| Cookie expirada | 401 → redirige a re-verificación (FASE 5) |
| Submit duplicado | `FOR UPDATE` + `canSubmitApplication` + `ALREADY_SUBMITTED` (FASE 6) |

### 9.10 Diferencias exactas que impiden reproducir en PERUMIN (resumen)

1. **Recuperación entre navegadores**: Afiliaciones la tiene (lookup → OTP → cookie); PERUMIN sólo `sessionStorage`.
2. **Detección de drafts por documento**: Afiliaciones la hace antes de RENIEC; PERUMIN no la hace.
3. **OTP**: Afiliaciones lo tiene cableado; PERUMIN sólo tiene challenge/senders sin endpoints ni modal real.
4. **Anti-enumeración**: PERUMIN aún no tiene lookup opaco ni respuesta uniforme.
5. **Unicidad de documento/contacto**: Afiliaciones la valida; PERUMIN no.
6. **Finalización**: Afiliaciones materializa expediente; PERUMIN no tiene submit/pago.
7. **Almacenamiento de archivos**: Afiliaciones S3; PERUMIN disco local.

### 9.11 Recomendación de implementación posterior, por fases (para PERUMIN)

- **Fase D1 — Lookup anti-enumeración**: conectar `RegistrationDraftLookupService` a un endpoint privado, respuesta
  byte-idéntica con challenge opaco (patrón `QueryVerificationService`), sin `hasApplication`.
- **Fase D2 — OTP real**: aprobar proveedor; cablear `RegistrationOtpChallengeService` + `Email/Sms/WhatsAppOtpSender`
  a rutas `POST /api/registration/otp/send` y `POST /api/registration/otp/verify`, con CSRF/rate-limit, `cooldownSeconds`,
  y consumo atómico. Mantener hash+pepper (ya más seguro que Afiliaciones). Conectar `RegistrationOtpModal`.
- **Fase D3 — Recuperación**: emitir cookie de recuperación tras verificación y restaurar `RegistrationDraft` por
  token, manteniendo `perumin38_draft_access` como frontera.
- **Fase D4 — Unicidad y política**: definir regla de duplicidad por edición/modalidad/credencial y validar contacto
  único (espejo de `assertContactUnique`).
- **Fase D5 — Finalización/pago**: sólo tras aprobación de pasarela; materializar inscripción y confirmación.

---

## Riesgos detectados en Afiliaciones (no presentar como seguro)

1. **Enumeración de postulaciones** en `POST /validate-document` (wizard): expone `hasApplication` y contactos
   parcialmente enmascarados antes de OTP (`ValidationResponseDTO` + `destinationChannels`). El flujo público
   `/consulta/verification` sí es anti-enumeración. **PERUMIN no debe replicar el camino del wizard**; usar el patrón público.
2. **Contactos parcialmente enmascarados** (`*** *** 123`, `a***@dominio.com`) pueden permitir correlación/inferencia.
3. **`VerificationCode.code` en claro** (no hasheado), a diferencia de `RegistrationOtpChallenge` (hash+pepper).
4. **`personId`/`person` no se persisten en `PersonContact`** en el submit (sólo en la aplicación), posible inconsistencia futura.

---

*Generado por auditoría de solo lectura. No se modificó código, Prisma, .env ni datos. Sin commits/push.*
