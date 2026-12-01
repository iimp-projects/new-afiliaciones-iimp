# PLAN — Correos Masivos (SUPER_ADMIN ONLY)

> Fase: análisis/documentación (sin cambios de código, migraciones, envíos, .env, commit ni push).
> Estado: PROPUESTA — pendiente de aprobación para implementar.

## 1. Objetivo

Implementar el módulo **Correos Masivos** accesible **exclusivamente** por `SUPER_ADMIN`,
con protección real en backend (no solo ocultamiento de menú), auditoría de acciones y sin
crear permisos funcionales nuevos (`email_campaign.*`).

---

## 2. Arquitectura de autorización existente (reutilizable)

Ubicación central: `modules/auth/context/`.

| Mecanismo | Archivo | Comportamiento |
|---|---|---|
| `requireAuth()` | `context/service.ts` | Valida sesión + `status === ACTIVE`; redirige a `/api/auth/session-expired` si no hay sesión. |
| `requireRole(roleSlugs[])` | `context/service.ts` | Lanza `AuthorizationError` si `user.role.slug` no está en la lista; redirige afiliados a `/intranet/mi-cuenta`. |
| `hasRole(roleSlugs[])` | `context/service.ts` | Versión booleana de `requireRole`. |
| `requirePermission(action, subject)` | `context/service.ts` | RBAC con comodín `manage:all`. |
| `getCurrentUser()` | `context/service.ts` | Devuelve `CurrentUserDTO` con `role: { id, slug }` y `permissions: Set<string>` (memoizado por request). |
| `isAffiliateUser(user)` | `context/types.ts` | Distingue identidad interna (admin) de afiliado externo. |
| `getInternalApiUser()` | `api-authorization.ts` | Devuelve usuario interno (o `null`); descarta afiliados. |
| `requireApiPermission(action, subject)` | `api-authorization.ts` | Para Route Handlers: `ApiAuthorizationError(401/403)`. |
| `apiAuthorizationStatus(error)` | `api-authorization.ts` | Mapea el error a status HTTP. |

### 2.1 Modelo de rol / usuario / sesión / auditoría

- `Role.slug` (enum de seeds): `SUPER_ADMIN`, `SYSTEM_ADMIN`, `COMITE_EVALUADOR`, `LOGISTICA`, `LEGAL`,
  `COMUNICACIONES`, `ATENCION_ASOCIADO`, `AUDITOR`, etc. (`prisma/seed/auth/data/roles.data.ts`).
- `SUPER_ADMIN` es el **único** rol con permiso `manage:all` (`prisma/seed/auth/data/role-permissions.data.ts:6`).
- `User.status` (`ACTIVE`/`INACTIVE`/…), `User.type`, `User.roleId` (`prisma/schema.prisma:10`).
- Sesión: `UserSession` (revocación/expiración) + `sessionService` (`prisma/schema.prisma:65`).
- Auditoría: `AuditLog` (`sys_audit_logs`, `prisma/schema.prisma:1006`) con `userId, action, entity,
  entityId, oldValues(Json), newValues(Json), endpoint, httpMethod, ipAddress, userAgent, createdAt`.
  Ya existe patrón de uso (p. ej. `PaymentRepository.createSandboxResetAudit`).

### 2.2 Navegación / sidebar

- `modules/navigation/Registry/NavigationRegistry.ts` (singleton) registra `ModuleDefinition`.
- `modules/navigation/Registry/Root.registry.ts` → `bootstrapNavigationModules()` registra `securityModuleDefinition`.
- `modules/navigation/Services/NavigationService.ts` → `getAuthorizedTree()` filtra por `permission` y `audience`
  (NO por rol hoy).
- `NavigationNode` (`Models/NavigationNode.ts`): `id, title, href, icon, type, permission{action,subject},
  children, order, audience, metadata` — **no tiene campo `role`**.
- `app/(workspace)/intranet/layout.tsx` → `requireAuth()` + `getAuthorizedNavigation()`.

### 2.3 Patrón de protección existente

- Página protegida por rol: `app/(workspace)/intranet/security/system-settings/page.tsx:8`
  → `await contextService.requireRole(["SUPER_ADMIN"])`.
- Server Actions protegidas por permiso: `modules/security/Users/Actions/user.actions.ts`
  → `await contextService.requirePermission("read", "users")` etc.
- Envío de correo existente: `modules/shared/Services/MailService.ts` → `getSmtpConfig()` (env `SMTP_*`).

---

## 3. Estrategia de protección propuesta

Regla central: **`user.role.slug === "SUPER_ADMIN"`**, en TODAS las capas. No se crean permisos `email_campaign.*`.

### 3.1 Visibilidad en el menú (19.1)

Añadir al `navigationTree` un grupo/item **"Correos Masivos"** (`href: "/intranet/correos-masivos"`).

Opciones para ocultarlo a no-SUPER_ADMIN:

- **Opción A (mínima, reutiliza lo existente):** usar `permission: { action: "manage", subject: "all" }`.
  Como hoy solo `SUPER_ADMIN` tiene `manage:all`, el nodo solo es visible para SUPER_ADMIN.
  Es la convención ya usada ("Configuración de pagos", "Inscripciones SIE").
- **Opción B (explícita por rol):** añadir campo opcional `roles?: string[]` a `NavigationNode` y en
  `NavigationService.filterAndSortTree` filtrar `node.roles` contra `user.role.slug`.
  (~10 líneas, retrocompatible.)

**Recomendación:** Opción B para que el menú sea exactamente "role === SUPER_ADMIN" y quede alineado
con el backend. (La opción A sirve si se prefiere cero cambios en el modelo de navegación; en ese caso
la seguridad real sigue siendo `requireRole` en backend.)

### 3.2 Protección de rutas / páginas (19.2)

- Layout `/intranet` ya aplica `requireAuth()` (sesión + activo) → cubre "sesión válida + activo".
- Cada página del módulo (`/intranet/correos-masivos` y subrutas) aplica:
  `await contextService.requireRole(["SUPER_ADMIN"])`.
- Resultado: no autenticado → redirección a `/api/auth/session-expired`; autenticado no-SUPER_ADMIN →
  `AuthorizationError` (usar la pantalla de acceso denegado existente / 403 según patrón del proyecto).

### 3.3 Protección backend — Route Handlers / Server Actions (19.3, 19.5)

Todas las operaciones vuelven a validar `SUPER_ADMIN` en servidor:

- **Server Actions** (preferido, siguiendo `user.actions.ts`): `await contextService.requireRole(["SUPER_ADMIN"])`.
- **Route Handlers** (POST/PUT/DELETE `/api/correos-masivos/...`): añadir helper reutilizable
  `requireApiRole(roleSlugs[])` en `modules/auth/context/api-authorization.ts` (espejo de
  `requireApiPermission`), que devuelve 401 (no sesión/inactivo) o 403 (no SUPER_ADMIN/afiliado).
  - `POST /api/correos-masivos/campaign` → create/update
  - `PUT/DELETE /api/correos-masivos/campaign/...`
  - `POST /api/correos-masivos/recipients/import`
  - `POST /api/correos-masivos/email/send|send-bulk|resend|retry|test`
  - (los nombres finales se ajustan al diseño real; todos exigen `SUPER_ADMIN`)

### 3.4 Envíos (19.4)

Antes de **cualquier** envío (individual, masivo, reenvío, reintento, prueba), el servicio de envío
re-valida: `requireRole(["SUPER_ADMIN"])` (que a su vez valida sesión + activo). Si falla: **no** se
envía ningún correo y se propaga el error 401/403.

### 3.5 Importación de Excel (19.5)

Subir/procesar/preview/confirmar/crear/modificar/eliminar destinatarios: solo SUPER_ADMIN, con la
misma validación server-side (`requireRole`/`requireApiRole`). La lectura del archivo se hace en servidor.

### 3.6 SMTP (19.6)

- Reutilizar `MailService` (server-side). Las credenciales SMTP se leen de `getSmtpConfig()` (env `SMTP_*`).
- **Discrepancia detectada:** el requerimiento menciona `PROV_MAIL_USERNAME` / `PROV_MAIL_PASSWORD`,
  pero el código actual usa `SMTP_USER` / `SMTP_PASS` (vía `SMTP_HOST/PORT/SECURE/FROM`). Se mantendrá la
  nomenclatura real existente (`SMTP_*`); documentar, no renombrar sin autorización.
- Nunca retornar credenciales SMTP al navegador ni registrarlas en auditoría/logs.

### 3.7 Auditoría del SUPER_ADMIN (19.7)

Reutilizar `AuditLog` (`sys_audit_logs`):
- `userId` = actorUserId; `action` = la acción; `entity` = "EmailCampaign"/"EmailRecipient";
  `entityId` = campaignId/recipientId; `newValues`(Json) = metadata (destinatarios, resumen);
  `ipAddress`/`userAgent`/`endpoint`/`httpMethod`.
- `actorEmail` se deriva de `user.email` y puede guardarse en `newValues` (o añadir columna `metadata`
  Json en una migración futura — fuera de esta fase).
- Acciones a registrar: `CAMPAIGN_CREATED/UPDATED/CANCELLED`, `RECIPIENTS_IMPORTED`,
  `RECIPIENT_CREATED/UPDATED/DELETED`, `EMAIL_TEST_SENT`, `EMAIL_SENT`, `EMAIL_FAILED`,
  `EMAIL_RESENT`, `EMAIL_RETRY`, `MASS_SEND_STARTED/COMPLETED/CANCELLED`.
- Nunca registrar: password SMTP, tokens, secretos, contenido sensible innecesario.

### 3.8 No crear permisos (19.8)

No se crean permisos `email_campaign.read/create/send/import`. Se reutiliza `requireRole(["SUPER_ADMIN"])`
y (para el menú) `manage:all` o el campo `roles` del nodo. Autorización centralizada y única.

### 3.9 Preparación futura (19.9)

La implementación queda preparada (por ejemplo, el helper `requireApiRole(["SUPER_ADMIN"])` y un posible
campo `roles` en el nodo de navegación) para que, si en el futuro se agregan `COMUNICACIONES`/`MARKETING`/
`ADMINISTRADOR_EVENTOS`, solo se cambie la lista de roles/permisos. **Hoy**: `SUPER_ADMIN → PERMITIDO`,
cualquier otro rol → DENEGADO (no se muestran ni se autorizan).

---

## 4. Casos de validación (requisito 20)

| Caso | Acción | Esperado |
|---|---|---|
| 1 | SUPER_ADMIN → `/intranet/correos-masivos` | 200 / acceso |
| 2 | Otro rol → URL directa `/intranet/correos-masivos` | 403 / acceso denegado |
| 3 | No autorizado → `POST /api/correos-masivos/send` | 403, sin envío |
| 4 | No autorizado → `POST /api/correos-masivos/import` | 403, sin procesar |
| 5 | Sin sesión → acceso | 401 / redirección a login (patrón `/api/auth/session-expired`) |
| 6 | SUPER_ADMIN → envío | correo procesado + resultado + auditoría |

---

## 5. Estructura de archivos propuesta (futuro, fuera de esta fase)

```
modules/communications/                     (o modules/afiliaciones/correos-masivos)
  Config/Navigation.ts                      (ModuleDefinition + nodo "Correos Masivos")
  Models/…                                  (Campaign, Recipient, Send, enums)
  DTOs/…                                    (schemas Zod)
  Services/…                                (CampaignService, RecipientService, SendService, ImportService, Audit)
  Repositories/…                            (Prisma)
  Actions/…                                 (Server Actions con requireRole)
  Views/…                                   (UI)
app/(workspace)/intranet/correos-masivos/page.tsx     (requireRole(["SUPER_ADMIN"]))
app/api/correos-masivos/**/route.ts                   (requireApiRole(["SUPER_ADMIN"]))
modules/navigation/Registry/Root.registry.ts          (registrar el nuevo módulo)
```

(Si se usa la Opción B de menú, añadir `roles?: string[]` a `NavigationNode` y el filtro en `NavigationService`.)

---

## 6. Conclusiones

- Existe autorización centralizada y reutilizable (`contextService.requireRole` / `requireApiPermission`).
- La protección propuesta es: menú filtrado por SUPER_ADMIN + `requireRole(["SUPER_ADMIN"])` en páginas/Server
  Actions + `requireApiRole(["SUPER_ADMIN"])` en Route Handlers + revalidación antes de envíos + auditoría con `AuditLog`.
- **No** se crean permisos `email_campaign.*`; **no** se toca SMTP (se reutiliza `MailService`/`SMTP_*`).
- Discrepancia documentada: `PROV_MAIL_USERNAME/PASSWORD` (requerimiento) vs `SMTP_USER/PASS` (código real).

### Estado de esta fase

```
CODE_CHANGED = NO
DATABASE_CHANGED = NO
PRISMA_CHANGED = NO
SSM_CHANGED = NO
AWS_CHANGED = NO
CONTAINER_CHANGED = NO
DEPLOY = NO
MIGRATIONS = NO
EMAILS_SENT = NO
COMMIT = NO
PUSH = NO
```
