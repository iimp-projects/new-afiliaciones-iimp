# AFILIACIONES IIMP — Auditoría del Sidebar del Panel Administrativo (`/intranet`)

**Código:** `AFILIACIONES-SIDEBAR-AUDIT-01`
**Fase:** Análisis exclusivo — sin implementación, sin cambios de código, sin migraciones, sin despliegues.
**Estado:** AUDITORÍA COMPLETADA — IMPLEMENTACIÓN PENDIENTE DE AUTORIZACIÓN.
**Fecha:** 2026-11-07

> Clasificación de hallazgos: **CONFIRMADO** (verificado en el repositorio), **INFERIDO** (deducido del código sin ejecución), **PENDIENTE DE VALIDACIÓN** (requiere runtime, datos o decisión de negocio).

---

## 1. Resumen ejecutivo

El sidebar del panel administrativo está construido sobre una **arquitectura modular de navegación declarativa** (`modules/navigation`), no sobre un menú hardcodeado. Un árbol de nodos (`NavigationNode`) se registra por módulos (`security`, `communications`), se **filtra y poda por permisos y audiencia en el servidor** (`NavigationService`), y se renderiza en cliente con `Sidebar` + `SidebarItem`.

La estructura actual **ya está segmentada en grupos** (MI CUENTA, MENÚ PRINCIPAL, GESTIÓN DE AFILIACIONES, SISTEMA INTEGRAL DE EVENTOS, SEGURIDAD Y USUARIOS, COMUNICACIONES, ADMINISTRACIÓN) y **ya soporta**: resaltado de módulo activo, apertura automática de sección, colapso de escritorio y drawer en móvil, y acentos dorados institucionales. Por tanto, la propuesta de reorganización es **factible como un reagrupamiento/renombrado de nodos existentes**, sin tocar permisos ni rutas.

Hallazgos críticos para planificar la implementación:

1. **ID duplicado** `nav-security-users` (Panel Principal y Usuarios del Sistema) — CONFIRMADO.
2. **Animaciones utilitarias inertes**: `animate-in`, `fade-in`, `zoom-in-95`, `slide-in-from-*` se usan en todo el UI, pero el plugin `tailwindcss-animate` **no está instalado** — CONFIRMADO (el efecto visual es INFERIDO al no ejecutarse).
3. **Sin persistencia de estado** (expansión y colapso se pierden al navegar) — CONFIRMADO.
4. **Accesibilidad incompleta**: sin `aria-expanded`/`aria-controls`, `outline-none` elimina el anillo de foco — CONFIRMADO.
5. **Inconsistencia de protección** en Centro de Notificaciones (`requireAuth` permite afiliados, aunque no aparece en su menú) — CONFIRMADO.

---

## 2. Arquitectura encontrada

### 2.1 Cadena de responsabilidad (flujo real)

```
intranet/layout.tsx (Server Component)
  ├─ contextService.requireAuth()                 → autenticación + guard de contraseña
  ├─ getAuthorizedNavigation()                    → árbol autorizado (memoizado con React cache())
  └─ <MainLayout navigationTree user>            → composición visual

MainLayout (client)
  ├─ <SessionManager>
  ├─ <Sidebar navigationTree isMobileOpen isCollapsed ...>
  └─ <Navbar user onToggleSidebar>

Sidebar (client)
  └─ navigationTree.map → <SidebarItem item isCollapsed ...>

SidebarItem (client, recursivo)
  ├─ group  → renderiza título de sección + hijos
  ├─ nodo con children → acordeón desplegable (estado local isOpen)
  └─ hoja   → <Link> "pastilla" con icono (DynamicIcon) + título + badge
```

### 2.2 Archivos clave

| Responsabilidad | Ruta |
|---|---|
| Layout contenedor | `app/(workspace)/intranet/layout.tsx` |
| Layout visual | `modules/layout/Components/MainLayout/MainLayout.tsx` |
| Sidebar | `modules/layout/Components/Sidebar/Sidebar.tsx` |
| Ítem recursivo | `modules/layout/Components/Sidebar/SidebarItem.tsx` |
| Header superior | `modules/layout/Components/Navbar/Navbar.tsx` |
| Resolución de iconos | `modules/layout/Utils/DynamicIcon.tsx` |
| Modelo de nodo | `modules/navigation/Models/NavigationNode.ts` |
| Definición de módulo | `modules/navigation/Models/ModuleDefinition.ts` |
| Registro (singleton) | `modules/navigation/Registry/NavigationRegistry.ts` |
| Composition Root | `modules/navigation/Registry/Root.registry.ts` |
| Servicio de filtrado | `modules/navigation/Services/NavigationService.ts` |
| Punto de entrada memoizado | `modules/navigation/Services/getAuthorizedNavigation.ts` |
| Adaptador RBAC | `modules/navigation/Adapters/AuthContextAdapter.ts` |
| Puerto de autorización | `modules/navigation/Ports/IAuthorizationProvider.ts` |
| Config navegación (admin + afiliado) | `modules/security/Config/Navigation.ts` |
| Config navegación (comunicaciones) | `modules/communications/Config/Navigation.ts` |
| RBAC / contexto | `modules/auth/context/service.ts` |

### 2.3 Construcción de los elementos del menú

- Los nodos se declaran **declarativamente** como `NavigationNode[]` en dos `ModuleDefinition` (`securityModuleDefinition`, `communicationsModuleDefinition`), registrados en `Root.registry.bootstrapNavigationModules()`.
- `NavigationService.filterAndSortTree()` aplica, en este orden:
  1. Poda `visibility: "hidden"` (para todos, incluido SUPER_ADMIN).
  2. Filtro por **audiencia** (`administrative` / `affiliate`).
  3. Regla `AFFILIATE_PROFILE_ONLY_MODE` (modo "solo perfil" para asociados).
  4. Evaluación de `permission` vía `contextService.hasPermission(action, subject)`.
  5. Poda de **grupos fantasma** (grupo sin hijos autorizados).
  6. Ordenamiento por `order` (ascendente; defecto `9999`).

- El tipo de nodo es `"item" | "group"`. Un `group` pinta el título de sección en mayúsculas; un nodo con `children` pero sin `href` se trata como acordeón; una hoja se pinta como `<Link>`.

### 2.4 Iconos y dependencias

- Iconos: **lucide-react** (v1.25.0), resueltos dinámicamente por nombre en `DynamicIcon` (`import * as Icons from "lucide-react"`). Fallback a `Folder` si el nombre no existe.
- **No hay** `framer-motion` ni `motion` en `package.json` ni en `node_modules` — CONFIRMADO.
- **No hay** `tailwindcss-animate` — CONFIRMADO (ver §5.2).
- Tailwind CSS **v4** con configuración por CSS (`app/globals.css`, `@theme`), tokens dorados IIMP: `--color-primary: #7f561e`, `--color-primary-container: #c39254`. En el código también se usan literales `#a3722a`, `#dca45c`, `#C5A059`.

---

## 3. Inventario completo de rutas

### 3.1 Menú administrativo (audiencia `administrative`)

Orden real según campo `order` (los grupos se ordenan entre sí por `order`; los hijos dentro de cada grupo por su propio `order`):

| # | Grupo (order) | Ítem | Ruta | Icono | Permiso | Estado |
|---|---|---|---|---|---|---|
| 1 | MI CUENTA (5) | Mi perfil | `/intranet/mi-perfil` | `UserRound` | — (ninguno) | Activo |
| 1 | MI CUENTA (5) | Centro de Notificaciones | `/intranet/notificaciones` | `Bell` | — (ninguno) | Activo |
| 2 | MENÚ PRINCIPAL (10) | Panel Principal | `/intranet` | `LayoutDashboard` | — (ninguno) | Activo |
| 3 | GESTIÓN DE AFILIACIONES (15) | Expedientes | `/intranet/expedientes` | `FolderOpen` | `read:applications` | Activo |
| 3 | GESTIÓN DE AFILIACIONES (15) | Asociados | `/intranet/asociados` | `UserCheck` | `read:associates` | Activo |
| 4 | SISTEMA INTEGRAL DE EVENTOS (18) | Inscripciones | `/intranet/sie/inscripciones` | `ClipboardList` | `manage:all` | Activo |
| 5 | SEGURIDAD Y USUARIOS (20) | Usuarios del Sistema | `/intranet/security/users` | `Users` | `read:users` | Activo |
| 5 | SEGURIDAD Y USUARIOS (20) | Roles y Permisos | `/intranet/security/roles` | `KeyRound` | `read:roles` | **Oculto** (`visibility: "hidden"`) |
| 5 | SEGURIDAD Y USUARIOS (20) | Auditoría del Sistema | `/intranet/security/audit` | `Activity` | `read:audit` | **Oculto** (`visibility: "hidden"`) |
| 5 | SEGURIDAD Y USUARIOS (20) | Configuración de pagos | `/intranet/security/system-settings` | `Settings` | `manage:all` | Activo |
| 6 | COMUNICACIONES (22) | Correos Masivos | `/intranet/correos-masivos` | `Mail` | `manage:all` | Activo |
| 7 | ADMINISTRACIÓN (25) | Centro de Alertas | `/intranet/alertas` | `BellRing` | `read:alerts` | Activo |
| 7 | ADMINISTRACIÓN (25) | Datos Academicos | `/intranet/master-data` | `Database` | `read:catalogs` | Activo |

### 3.2 Menú de asociado (audiencia `affiliate`)

Con `AFFILIATE_PROFILE_ONLY_MODE = true` (estado actual), el menú efectivo es: **Mi perfil** + **OneMine** (Biblioteca virtual). El resto queda oculto por la regla R70:

| Grupo | Ítem | Ruta | Notas |
|---|---|---|---|
| MENÚ PRINCIPAL | Inicio | `/intranet/mi-cuenta` | Suprimido por R70 |
| MI CUENTA | Mi perfil | `/intranet/mi-cuenta/perfil` | Permitido en R70 |
| MI CUENTA | Mi carnet virtual | `/intranet/mi-cuenta/carnet` | `visibility: "hidden"` |
| MI CUENTA | Mi membresía / Pagos / Beneficios / Eventos / Documentos / Soporte | `/intranet/mi-cuenta/*` | Suprimidos por R70 |
| Biblioteca virtual | OneMine | `/api/integrations/onemine` | `openInNewTab`, permitido en R70 |

### 3.3 Componente asociado y funcionalidad por opción

| Ítem | Componente (View) | Funcionalidad |
|---|---|---|
| Panel Principal | `modules/dashboard/Views/DashboardWorkspace.tsx` | Dashboard institucional con KPIs, gráficos (recharts/d3/topojson) |
| Mi perfil | `modules/profile/Components/InternalProfileView.tsx` | Perfil del usuario interno |
| Centro de Notificaciones | `modules/afiliaciones/notifications/Views/NotificationsCenter.tsx` | Lista de notificaciones personales |
| Expedientes | `modules/afiliaciones/expedientes/Views/ExpedientesWorkspace.tsx` | Gestión de postulaciones/expedientes |
| Asociados | `modules/afiliaciones/asociados/Views/AsociadosWorkspace.tsx.tsx` | Directorio de asociados |
| Inscripciones | `modules/afiliaciones/associates-integration/Views/AssociateIntegrationsView.tsx` | Inscripciones SIE / integración de asociados |
| Usuarios del Sistema | `modules/security/Users/Views/UsersView.tsx` | ABM de usuarios |
| Configuración de pagos | `modules/security/system-settings/Views/SystemSettingsView.tsx` | Ajustes del sistema (pagos) |
| Correos Masivos | `modules/communications/Views/CorreosMasivosView.tsx` | Campañas de correo masivo |
| Centro de Alertas | `modules/afiliaciones/alerts/Views/OperationalAlertsWorkspace.tsx` | Alertas operativas |
| Datos Academicos | `modules/master-data/Components/MasterDataView.tsx` | Datos maestros / catálogos |

### 3.4 Submódulos detectados

- **Correos Masivos**: submódulos `campanas/nueva` y `campanas/[id]` (`app/(workspace)/intranet/correos-masivos/campanas/*`).
- **mi-cuenta (portal asociado)**: layout propio (`mi-cuenta/layout.tsx`) con guard R70.
- **SIE**: `sie/inscripciones` (activo) y `sie/asociados` (legacy, redirige a inscripciones).

### 3.5 Rutas huérfanas / legacy (CONFIRMADO)

- `app/(workspace)/intranet/dashboard/DashboardClient.tsx` — componente cliente **sin `page.tsx`** (no genera ruta). Código muerto. El dashboard real es `modules/dashboard/Views/DashboardWorkspace.tsx`.
- `app/(workspace)/intranet/sie/asociados/page.tsx` — redirige a `/intranet/sie/inscripciones`.

---

## 4. Matriz de visibilidad por rol

Legenda: **V** visible en menú; **—** no visible; **(H)** ruta protegida pero oculta del menú.

| Ítem | SUPER_ADMIN | SYSTEM_ADMIN | ATENCION_ASOCIADO | COMITE_EVALUADOR | LOGISTICA | VALIDADOR | AUDITOR | TESORERIA / CONTABILIDAD / CAJA | ASOCIADO (R70) |
|---|---|---|---|---|---|---|---|---|---|
| Panel Principal | V | V | V | V | V | V | V | V | — |
| Mi perfil | V | V | V | V | V | V | V | V | V (perfil afiliado) |
| Centro de Notificaciones | V | V | V | V | V | V | V | V | — |
| Expedientes (`read:applications`) | V | V | V | V | V | V | — | — | — |
| Asociados (`read:associates`) | V | — | V | V | V | — | — | — | — |
| Inscripciones (`manage:all`) | V | — | — | — | — | — | — | — | — |
| Usuarios del Sistema (`read:users`) | V | V | — | — | — | — | — | — | — |
| Roles y Permisos (H) | — | — | — | — | — | — | — | — | — |
| Auditoría del Sistema (H) | — | — | — | — | — | — | — | — | — |
| Configuración de pagos (`manage:all`) | V | — | — | — | — | — | — | — | — |
| Correos Masivos (`manage:all`) | V | — | — | — | — | — | — | — | — |
| Centro de Alertas (`read:alerts`) | V | — | V | — | — | — | — | — | — |
| Datos Academicos (`read:catalogs`) | V | — | — | — | — | — | — | — | — |

**Notas de visibilidad:**

- La visibilidad del menú la decide **únicamente el servidor** en `NavigationService.filterAndSortTree()`: `permission` + `audience` + `visibility`. El cliente (`SidebarItem`) solo recibe el árbol ya filtrado.
- **Super Admin** ve todo salvo los nodos `visibility: "hidden"` (Roles y Permisos, Auditoría). `manage:all` actúa como comodín en `contextService.hasPermission`.
- **SYSTEM_ADMIN** tiene un conjunto amplio pero **no** `manage:all`, por lo que **no ve** Inscripciones, Configuración de pagos ni Correos Masivos.
- Los ítems `manage:all` (Inscripciones, Configuración de pagos, Correos Masivos) son efectivamente **exclusivos de SUPER_ADMIN** en la práctica.
- `Centro de Notificaciones` y `Mi perfil` (administrativo) **no exigen permiso**: aparecen para todo usuario administrativo.

---

## 5. Problemas de UI/UX detectados

### 5.1 ID duplicado en la configuración de navegación — CONFIRMADO

`nav-security-users` está definido **dos veces** en `modules/security/Config/Navigation.ts`:

- Línea 15 — "Panel Principal" (`/intranet`, grupo `group-main`).
- Línea 60 — "Usuarios del Sistema" (`/intranet/security/users`, grupo `group-security`).

Hoy no colisiona en el render porque React usa `key={node.id}` dentro de cada grupo (mapas distintos), pero es un **riesgo de integridad** (cualquier flatten/unificación de claves o herramienta de análisis producirá duplicados). Debe corregirse el ID en la fase de implementación.

### 5.2 Animaciones utilitarias inertes — CONFIRMADO (efecto visual INFERIDO)

El proyecto usa ampliamente `animate-in`, `fade-in`, `zoom-in-95`, `slide-in-from-*` (en `SidebarItem.tsx:138`, `Navbar.tsx:218/390`, y decenas de vistas). Estas utilidades pertenecen al plugin `tailwindcss-animate`, que **no está en `package.json`, ni en `postcss.config.mjs` (solo `@tailwindcss/postcss`), ni en `node_modules`**. Tailwind v4 no las incluye por defecto; por tanto **no generan CSS** (efecto visual inexistente — INFERIDO al no ejecutar la app).

Implicación: las transiciones "animadas" actuales son en realidad solo `transition-all duration-300` (CSS nativo), que sí funcionan. La promesa de animaciones de entrada/entrada de menús no se está cumpliendo.

### 5.3 Sin persistencia de estado — CONFIRMADO

No hay `localStorage`, `sessionStorage` ni `useLocalStorage` en todo el repositorio. El estado `isOpen` de cada acordeón vive en `useState` local de `SidebarItem` y **se reinicia al navegar** (el componente se vuelve a montar). El colapso de escritorio (`isDesktopCollapsed` en `MainLayout`) tampoco se persiste. En móvil, el drawer se cierra al navegar (correcto), pero en escritorio el usuario pierde su configuración de expansión en cada navegación.

### 5.4 Accesibilidad incompleta — CONFIRMADO

- El acordeón (`SidebarItem.tsx:64-84`) usa `<button>` sin `aria-expanded` ni `aria-controls`; el lector de pantalla no puede inferir el estado abierto/cerrado.
- `outline-none` está presente en los botones y enlaces del sidebar (`SidebarItem.tsx:67,111`), **eliminando el anillo de foco** visible para teclado.
- En modo colapsado, el "tooltip" es el atributo nativo `title` (`SidebarItem.tsx:66,108`), no accesible por teclado ni en pantallas táctiles.
- El logo usa `alt="IIMP Logo"` (aceptable), pero no hay `aria-label` diferenciado entre estados colapsado/expandido.

### 5.5 Inconsistencia de protección: Centro de Notificaciones — CONFIRMADO

`app/(workspace)/intranet/notificaciones/page.tsx` protege con `requireAuth()` (cualquier sesión activa, incluidos afiliados), pero el ítem de menú es `audience: "administrative"`. Un afiliado **no ve** el enlace, pero **puede acceder a la ruta** escribiéndola directamente. Posible brecha de superficie de ataque o inconsistencia de negocio — PENDIENTE DE VALIDACIÓN con producto.

### 5.6 Ortografía / consistencia — CONFIRMADO

- "Datos Academicos" carece de tilde ("Datos Académicos"). PENDIENTE DE VALIDACIÓN si se mantiene el texto actual en la reorganización.
- "Panel Principal" y "Dashboard" se usan indistintamente (el ítem se llama "Panel Principal" pero el breadcrumb del header muestra "Dashboard"/"Resumen").

### 5.7 Código muerto / legacy — CONFIRMADO

- `app/(workspace)/intranet/dashboard/DashboardClient.tsx` (725 líneas) sin `page.tsx` asociado.
- `modules/layout/Components/Sidebar/Sidebar.tsx` contiene bloques comentados de `signOut` de `next-auth` (remanente migrado a `logoutAction`).

---

## 6. Estructura de navegación recomendada

La propuesta es viable como **reorganización declarativa** de los nodos ya existentes. No requiere tocar rutas, permisos ni componentes de vista, salvo el archivo de configuración de navegación y la capa de presentación del sidebar.

### 6.1 Estructura objetivo (validada contra el repositorio)

**Panel Principal**
- Dashboard (fijo) — hoy `nav-security-users`/`Panel Principal` → renombrar a "Dashboard", `href: "/intranet"`, `icon: LayoutDashboard`, sin permiso (visible para todo administrativo).

**Gestión de Afiliaciones** (ya existe como `group-afiliaciones`)
- Expedientes (`/intranet/expedientes`, `read:applications`)
- Asociados (`/intranet/asociados`, `read:associates`)

**Eventos** (hoy `group-sie` "SISTEMA INTEGRAL DE EVENTOS")
- Inscripciones (`/intranet/sie/inscripciones`, `manage:all`)

**Comunicaciones** (consolida hoy dispersos en MI CUENTA / COMUNICACIONES / ADMINISTRACIÓN)
- Centro de Notificaciones (`/intranet/notificaciones`, sin permiso)
- Correos Masivos (`/intranet/correos-masivos`, `manage:all`)
- Centro de Alertas (`/intranet/alertas`, `read:alerts`)

**Administración** (consolida SEGURIDAD Y USUARIOS + ADMINISTRACIÓN)
- Usuarios del Sistema (`/intranet/security/users`, `read:users`)
- Configuración de pagos (`/intranet/security/system-settings`, `manage:all`)
- Datos Académicos (`/intranet/master-data`, `read:catalogs`)

**Perfil**
- Acceso desde el encabezado superior (ya implementado: dropdown del `Navbar` con "Ver perfil" → `/intranet/mi-perfil`).

### 6.2 Validación de compatibilidad

| Aspecto | Resultado |
|---|---|
| Rutas | No cambian; solo se reordenan/renombran grupos e ítems. **Compatible**. |
| Permisos | Cada ítem conserva su `permission` actual. La poda de grupos fantasma evita grupos vacíos. **Compatible**. |
| "Mi perfil" fuera del sidebar | El `Navbar` ya enlaza a `/intranet/mi-perfil`. Eliminar el grupo MI CUENTA no rompe el acceso. **Compatible** (ver riesgo §8.4). |
| "Dashboard" como elemento fijo | Equivale al ítem "Panel Principal" actual, sin permiso. **Compatible**. |
| Grupos heterogéneos en permisos | Para roles que solo ven un subconjunto (p. ej. ATENCION_ASOCIADO ve Notificaciones + Alertas pero no Correos), el grupo "Comunicaciones" no queda vacío; si quedara vacío, el servicio lo poda. **Compatible**. |

### 6.3 Incompatibilidades / precauciones

1. **IDs**: el ID duplicado `nav-security-users` debe resolverse (renombrar el ítem "Panel Principal" a, p. ej., `nav-dashboard`). Los IDs son referenciados por las pruebas (`NavigationService.test.ts`) y por la regla R70 (`isAffiliateProfileOnlyItemAllowed` usa IDs de afiliados, no los de admin).
2. **Tests existentes** asumen el orden y títulos actuales (p. ej. "ubica Mi perfil antes de Panel Principal", "group-security tiene 2 hijos para SUPER_ADMIN"). La reorganización **requerirá actualizar** `modules/navigation/Tests/NavigationService.test.ts`; el cambio de comportamiento es esperado pero debe ser explícito.
3. **Configuración de pagos** está actualmente bajo SEGURIDAD Y USUARIOS y depende de `requireRole(["SUPER_ADMIN"])` en la página. Moverlo a "Administración" es solo visual; la protección se mantiene. Sin cambios funcionales.
4. "Centro de Notificaciones" bajo "Comunicaciones" mantiene su permiso vacío (visible para todos los administrativos). Si se desea restringirlo, es una decisión de negocio fuera del alcance de esta auditoría (PENDIENTE DE VALIDACIÓN).

---

## 7. Componentes que requieren cambios

| Componente | Cambio previsto | Alcance |
|---|---|---|
| `modules/security/Config/Navigation.ts` | Reordenar/renombrar grupos; corregir ID duplicado; mover ítems (Notificaciones → Comunicaciones, Alertas → Comunicaciones, Usuarios/Config pagos → Administración, Datos Académicos → Administración); eliminar grupo MI CUENTA (admin); renombrar SIE → Eventos | Config declarativa (principal) |
| `modules/communications/Config/Navigation.ts` | Opcional: absorber Correos Masivos en el grupo Comunicaciones redefinido (o mantener módulo, solo ajustar `order`) | Config declarativa |
| `modules/layout/Components/Sidebar/SidebarItem.tsx` | Añadir `aria-expanded`/`aria-controls`; restaurar anillo de foco; persistencia de expansión (si se aprueba); transición 180–220 ms; tooltip accesible en colapsado | Presentación |
| `modules/layout/Components/Sidebar/Sidebar.tsx` | Opcional: persistencia de colapso; `aria-label` de logo por estado | Presentación |
| `modules/layout/Components/MainLayout/MainLayout.tsx` | Persistencia de `isDesktopCollapsed` (si se aprueba) | Presentación |
| `modules/navigation/Tests/NavigationService.test.ts` | Actualizar aserciones de orden/títulos/IDs | Pruebas |
| `app/(workspace)/intranet/dashboard/DashboardClient.tsx` | Evaluar eliminación (código muerto) — decisión separada | Limpieza |

**Sin cambios**: rutas, `page.tsx`, servicios de dominio, repositorios, `contextService`, esquema Prisma, seeds, permisos.

---

## 8. Riesgos y mitigaciones

| # | Riesgo | Tipo | Mitigación |
|---|---|---|---|
| 1 | **Regresión de visibilidad por rol** al reagrupar ítems | Alto | Conservar `permission`/`audience` de cada nodo; validar con matriz §4 y con `NavigationService.test.ts` (SUPER_ADMIN, SYSTEM_ADMIN, ATENCION_ASOCIADO, COMITE, rol vacío, afiliado) |
| 2 | **Componentes compartidos**: `Sidebar`/`SidebarItem`/`MainLayout`/`Navbar` son usados también por el portal afiliado (`mi-cuenta`) | Alto | Probar ambos árboles (administrativo y afiliado R70); no alterar la lógica de `audience` ni `AFFILIATE_PROFILE_ONLY_MODE` |
| 3 | **Hidratación por estado persistido** (si se introduce `localStorage`) | Medio | Inicialización diferida tras `mounted` (evitar SSR mismatch); o usar cookie servidor. Valor inicial neutro |
| 4 | **ID duplicado** `nav-security-users` | Medio | Renombrar a `nav-dashboard`; verificar referencias (solo en tests) |
| 5 | **Comportamiento móvil**: drawer, backdrop, y cierre automático | Medio | Probar <1024px; conservar `onMobileClick` para cerrar tras navegación |
| 6 | **Pérdida del acceso a "Mi perfil"** en el sidebar | Medio | El header ya enlaza `/intranet/mi-perfil`; comunicar el cambio. Alternativa: mantener un acceso secundario |
| 7 | **Animaciones inertes** (`animate-in`…) si se intenta reutilizarlas | Bajo | No depender de ellas; usar `transition-all duration-200` (CSS nativo) para las nuevas transiciones |
| 8 | **Accesibilidad**: regresión del foco | Bajo | No aplicar `outline-none` en elementos interactivos; añadir `focus-visible:ring` |

---

## 9. Plan de implementación por etapas

> Sujeto a autorización. Cada etapa es independiente, verificable y reversible.

**Etapa 0 — Baseline (pre-cambio)**
- Ejecutar `npm run check` (typecheck + lint + test) y capturar estado verde.
- Confirmar manualmente el menú renderizado para SUPER_ADMIN y un rol limitado (pantalla de referencia).

**Etapa 1 — Corrección de datos de navegación (sin UI)**
- Corregir ID duplicado (`nav-dashboard`).
- Aplicar reorganización de grupos/títulos en `Config/Navigation.ts` manteniendo `permission`/`audience`/`href` intactos.
- Actualizar `NavigationService.test.ts` a la nueva estructura esperada.
- Verificar con `npm run test` (módulo navigation) y `npm run typecheck`.

**Etapa 2 — Presentación y accesibilidad del sidebar**
- Añadir `aria-expanded`/`aria-controls`; `focus-visible:ring`.
- Ajustar transiciones a `duration-200` (180–220 ms).
- (Si se aprueba) persistencia local de expansión y colapso con guard de hidratación.
- (Si se aprueba) tooltip accesible en modo colapsado.
- Probar navegación por teclado y lector de pantalla.

**Etapa 3 — Validación funcional**
- Matriz de visibilidad por rol (§4) manual en QA.
- Smoke test de cada ruta del menú en roles representativos.
- Verificar acceso directo no autorizado (401/error/redirect) para rutas protegidas.

**Etapa 4 — Limpieza (separada, opcional)**
- Evaluar eliminación de `DashboardClient.tsx` huérfano.

---

## 10. Criterios de aceptación verificables

1. El menú de un **SUPER_ADMIN** muestra exactamente: Dashboard; Gestión de Afiliaciones (Expedientes, Asociados); Eventos (Inscripciones); Comunicaciones (Centro de Notificaciones, Correos Masivos, Centro de Alertas); Administración (Usuarios del Sistema, Configuración de pagos, Datos Académicos). Sin "Mi perfil" en el sidebar.
2. El menú de un **rol limitado** (p. ej. ATENCION_ASOCIADO) muestra solo los grupos no vacíos según su matriz de permisos; los grupos vacíos no se renderizan.
3. Un **afiliado en R70** sigue viendo únicamente "Mi perfil" + "OneMine" (sin regresión).
4. Cada ítem conserva su `href` y `permission` originales; el acceso directo a rutas protegidas sigue siendo denegado en el servidor (`requirePermission`/`requireRole`).
5. El acordeón de la sección activa se abre automáticamente al cargar una ruta anidada.
6. Las transiciones de apertura/cierre y de colapso duran 180–220 ms.
7. Cada botón de acordeón expone `aria-expanded` y `aria-controls` correctos; el foco por teclado es visible.
8. En pantalla <1024px, el sidebar se comporta como drawer superpuesto y se cierra al navegar.
9. `npm run check` (typecheck + lint + test) finaliza sin errores.
10. No se introducen dependencias nuevas (sin `framer-motion`/`motion`/`tailwindcss-animate`).

---

## Anexo A — Clasificación de hallazgos (resumen)

| Hallazgo | Clasificación |
|---|---|
| ID duplicado `nav-security-users` | CONFIRMADO |
| `animate-in`/`fade-in`/`zoom-in-95`/`slide-in-*` sin `tailwindcss-animate` | CONFIRMADO (efecto visual INFERIDO) |
| Sin persistencia de expansión/colapso | CONFIRMADO |
| Sin `aria-expanded`/`aria-controls`; `outline-none` | CONFIRMADO |
| Centro de Notificaciones protegido solo con `requireAuth` | CONFIRMADO (decisión de negocio PENDIENTE) |
| `DashboardClient.tsx` huérfano (sin `page.tsx`) | CONFIRMADO |
| "Datos Academicos" sin tilde | CONFIRMADO |
| Frecuencias de uso por ítem | INFERIDO / PENDIENTE DE VALIDACIÓN (sin analítica en el repo) |
| Ausencia de `framer-motion`/`motion` | CONFIRMADO |
| Colisiones de IDs en flatten futuro | INFERIDO |

---

**AUDITORÍA COMPLETADA — IMPLEMENTACIÓN PENDIENTE DE AUTORIZACIÓN.**
