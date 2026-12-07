# SIE-QUOTAS-AUDIT-01 — Auditoría integral de creación y generación de cuotas

| | |
|---|---|
| Fecha | 2026-12-03 |
| Alcance | SIE 2.0 (`C:\xampp\htdocs\sistema-eventos`) y Afiliaciones (`C:\xampp\htdocs\afiliaciones-desarrollo`) |
| Ambiente | LOCAL exclusivamente (SQL Server Docker `siemax3` en `localhost:1435`; PostgreSQL local de Afiliaciones) |
| Modalidad | Auditoría de solo lectura: sin cambios de código, sin migraciones, sin escrituras de datos, sin generación de cuotas, sin commits/push, sin despliegues |
| Evidencia | Código fuente, catálogo SQL Server, consultas agregadas de solo lectura y 15 pruebas unitarias mockeadas ejecutadas |
| Dictamen | **AUDIT-COMPLETE** (alcance local) — **no apto todavía para implementación nativa sin prerrequisitos** |

> Nota de alcance: las cifras de datos provienen de la base local `siemax3` (restaurada desde un respaldo; ver `sistema-eventos/docker-compose.yml`), no de producción. Son indicativas y pueden diferir de producción. No se ejecutó ningún proceso que escriba datos.

### Registro de correcciones (SIE-QUOTAS-MIGRATION-00)

| # | Corrección solicitada | Aplicación en este informe |
|---|---|---|
| 1 | 46.157 ≈ 56 % de 82.448, no 53 % | Corregido en §1, §8.5, §11, §12 (R9) y §15. Cálculo: 46.157 / 82.448 = 55,98 % |
| 2 | Las bases locales no son necesariamente el mismo snapshot | Añadido en §1, §8 y §9.5; toda diferencia de conteo se trata como posible diferencia de snapshot |
| 3 | No inferir pérdida/duplicación por diferencias de conteo | Añadido en §1, §8.3–§8.5 y §9.5; la conciliación exige clave y misma foto |
| 4 | Diferenciar saldo pendiente de estado de facturación | Añadido en §8.3, §9.2 y §9.5 |
| 5 | Compartir año no implica duplicado | Corregido en §1, §5.1, §8.4, §11 y §18 |
| 6 | Identidad con múltiples `SocCod` | Añadido en §4.2, §9.3, §13.5 y en el contrato CUOTAS-01 |
| 7 | Diferenciar generación masiva de servicios vs de cuotas | Reforzado en §1, §2.4, §11 y §7.5 |
| 8 | Revisar todas las vías de escritura | Nueva §7.5 "Vías de escritura de cuotas" |
| 9 | Una clave nueva no debe crear otra cuota para la misma intención/período | Corregido en §3.5, §15 (caso 13) y contrato CUOTAS-01 |

---

## 1. Resumen ejecutivo

1. **El SIE 2.0 sí genera cuotas de forma nativa**, pero con tres caminos distintos y reglas que no son equivalentes entre sí:
   - **Individual (pantalla SOC):** `POST /cuotas-socios/asociados/{socio}/nueva-cuota` → `ProcesoCuotasService.crearCuotaSocio`. Copia **moneda, importe y tipo de la última cuota**; calcula el período; **no es idempotente**.
   - **Individual (integración Afiliaciones):** `POST /integraciones/afi/cuotas-socios/asociados/{socio}/nueva-cuota` → `ProcesoCuotasService.crearCuotaSocioIdempotente`. Agrega `idempotencyKey` y valida las condiciones esperadas de la vista previa. Es el contrato que usa Afiliaciones.
   - **Masivo / automático:** `GeneracionCuotasService` (solo completa servicios `ATESR10` de cuotas existentes y separa morosos) y `ProcesoCuotasService` + `TareaCuotasSocios` (crea la cuota y su servicio, una por socio y por corrida, tope 3.000, proceso diario).
2. **Afiliaciones no genera cuotas de forma nativa.** Hoy funciona como espejo de lectura de SIE (`associate_quotas`) y orquestador de la creación individual delegando la escritura en SIE. No posee motor de elegibilidad, tarifas, numeración ni proceso masivo/automático propios.
3. **La paridad funcional es parcial.** El espejo local no replica saldo (`SocPagSdo`), abonado (`SocPagACt`), tipo/serie/número/fecha de documento ni la moneda de origen con el mismo detalle; por eso no puede reconstruir deuda, pagos parciales ni conciliación financiera.
4. **Hay riesgos financieros concretos:** 4.282 cuotas con saldo inconsistente, 2 socios con más de una cuota `C` en el mismo año (4 filas; **no implica duplicado**), 18 socios con períodos solapados, 141 cuotas de A/E sin tarifa del año, 2.484 socios con más de 3 cuotas sin pagar en la foto local y 46.157 cuotas `C` (56,0 %) sin línea de servicio.
5. **La fuente de verdad actual es SIE** para generar, consultar, modificar, pagar, facturar, actualizar saldos y administrar tarifas. Afiliaciones solo replica y orquesta. Mantener dos sistemas capaces de generar cuotas sin un control de unicidad e idempotencia es el mayor riesgo de duplicación.
6. **No es seguro avanzar a la implementación nativa** hasta cerrar los prerrequisitos de la sección 18: congelar GeneXus, designar un único escritor, resolver calidad de datos, definir propiedad de Tarifas, endurecer idempotencia/unicidad y acordar la transición y el rollback.

---

## 2. Arquitectura actual del SIE 2.0

### 2.1 Composición

| Capa | Evidencia |
|---|---|
| Backend Java 8, Jersey, JDBC, Maven (WAR Tomcat 7) | `sistema-eventos/README.md` |
| Frontend React 19 + Vite | `sistema-eventos/eventos-frontend` |
| Servicio de personas separado | `sistema-eventos/servicio-persona` |
| Base SQL Server `siemax3` | `eventos-backend/src/main/java/com/servicios/eventos/api/db/Database.java:37-49` |

Flujo predominante: **Resource → Service → Repository → JDBC/SQL Server**. No hay ORM ni migraciones versionadas de la base `siemax3`; el esquema vive en la base y se documenta en `docs/PASE-PRODUCCION-BD.md`.

### 2.2 Componentes del módulo de cuotas

| Elemento | Archivo / método | Rol |
|---|---|---|
| Recurso pantalla | `resource/CuotasSocioResource.java` | Endpoints `/cuotas-socios/*` (sistema `SOC`) |
| Recurso integración | `resource/IntegracionCuotasSocioResource.java` | Endpoints `/integraciones/afi/cuotas-socios/*` |
| Servicio de asociados/cuotas (consulta y detalle) | `service/AsociadoCuotaService.java` | Lista, detalle, ficha, asignación de empresa; delega la creación |
| Servicio de proceso y cuota individual | `service/ProcesoCuotasService.java` | Proceso diario, vista previa, cuota individual e idempotente |
| Servicio de generación masiva de servicios | `service/GeneracionCuotasService.java` | Completa `ATESR10` de cuotas sin servicio y separa morosos |
| Servicio de facturación de cuotas | `service/CuotaSocioService.java` | Agrupa cuotas y genera vouchers (no crea cuotas) |
| Servicio de tarifas | `service/TarifaSocioService.java` | CRUD de `ABTSO10` |
| Repositorios | `repo/ProcesoCuotasRepository.java`, `repo/GeneracionCuotasRepository.java`, `repo/CuotaSocioRepository.java`, `repo/SocioRepository.java`, `repo/ServicioSocioRepository.java`, `repo/TarifaSocioRepository.java`, `repo/AsociadoConsultaRepository.java`, `repo/LogSeguridadRepository.java` | SQL directo |
| Tarea programada | `tarea/TareaCuotasSocios.java` | Disparador diario del proceso |
| Modelos | `model/CuotaSocio.java`, `model/TarifaAnno.java`, `model/LineaServicioCreada.java` | Dominio mínimo |
| DTO | `dto/NuevaCuotaResponse.java`, `dto/NuevaCuotaIntegracionRequest.java`, `dto/CuotaEstadoResponse.java`, `dto/TarifaSocioRequest/Response.java`, `dto/AsociadoCuotaResponse.java`, etc. | Contratos |

### 2.3 Pantallas y rutas administrativas

| Menú / ruta | Página | Función |
|---|---|---|
| Socios → Asociados (`/socios/asociados`) | `AsociadosPage.jsx` | Lista, detalle de cuotas, botón **Crear cuota**, facturación individual |
| Socios → Asociados adherentes (`/socios/adherentes`) | `AdherentesPage.jsx` | Consulta de adherentes (empresas); `AMSAD10/20/30`, no usa `AMSOC30` |
| Socios → Certificados (`/socios/certificados`) | `CertificadosAsociadosPage.jsx` | Certificados |
| Socios → Facturación Grupal (`/socios/cuotas`) | `CuotasSocioPage.jsx` | Agrupa y factura cuotas existentes |
| Socios → Generación de cuotas (`/socios/generacion`) | `GeneracionCuotasPage.jsx` | Servicios faltantes, separados y proceso diario |
| Socios → Tarifas de cuotas (`/socios/tarifas`) | `SociosTarifasPage.jsx` | CRUD `ABTSO10` |

Evidencia de rutas: `eventos-frontend/src/App.jsx:145-151` y `eventos-frontend/src/shell/AppShell.jsx:527-544`.

### 2.4 Endpoints del módulo

| Método y ruta | Escritura | Función |
|---|---|---|
| `GET /cuotas-socios/asociados/{socio}` | No | Detalle con cuotas y `nuevaCuota` |
| `POST /cuotas-socios/asociados/{socio}/nueva-cuota` | Sí (`SOC`) | **Creación individual legacy (sin idempotencia)** |
| `POST /cuotas-socios/asociados` | Sí (`SOC`) | Alta de asociado (crea inscripción + cuota + servicios) |
| `GET /cuotas-socios/generacion/servicios` | No | Vista previa de cuotas sin servicio |
| `POST /cuotas-socios/generacion/servicios` | Sí (`SOC`) | Genera servicios faltantes (hasta 500; tope 2.000) |
| `GET /cuotas-socios/generacion/separados` | No | Socios con >3 cuotas sin pagar |
| `POST /cuotas-socios/generacion/separados` | Sí (`SOC`) | Pasa a Separado |
| `GET /cuotas-socios/proceso` | No | Estado del proceso diario |
| `GET /cuotas-socios/proceso/vista-previa` | No | Qué haría hoy |
| `PUT /cuotas-socios/proceso/interruptor` | Sí (`SOC`) | Enciende/apaga `ABPSI10 225` |
| `POST /cuotas-socios/proceso/ejecutar` | Sí (`SOC`) | Corrida manual en segundo plano |
| `GET/POST/PUT/DELETE /cuotas-socios/tarifas*` | Mixto | CRUD `ABTSO10` |
| `GET/POST /integraciones/afi/cuotas-socios/asociados/{socio}/preview|nueva-cuota` | Mixto | Contrato Afiliaciones con idempotencia |
| `GET /asociados/estado` | No | Historial de cuotas por documento (sistema `ASO`) |
| `POST /asociados` | Sí (`ASO`) | Alta/renovación con pago; **segunda vía que crea cuotas** |

### 2.5 Seguridad y permisos

- `@Secured(sistema = "SOC")` en la clase de cuotas y `escritura = true` en los métodos que escriben (`CuotasSocioResource.java:35,68,89,117,130,199,250,311,325,384,396`).
- El mecanismo exige token Bearer y, para `sistema`, que el usuario tenga el código `SOC` otorgado en `ABSUS10` (`security/Secured.java:30-37`, `security/AuthFilter.java`).
- **No hay permiso granular** por acción en SIE: cualquier usuario con `SOC` + escritura puede crear cuotas, cambiar el interruptor, generar servicios, separar socios y administrar tarifas.
- El alta/renovación con pago usa el sistema `ASO` (`AsociadosResource.java:24`).
- Afiliaciones usa permisos `read/export/sync/create:quotas` (`prisma/seed/auth/data/permissions.data.ts:110-115`). `create:quotas` está en `SYSTEM_ADMIN` y `TESORERIA` (`prisma/seed/auth/data/role-permissions.data.ts`).

### 2.6 Tareas programadas

`StartupListener` inicia `TareaPagosSap`, `TareaCuotasSocios`, `TareaTipoCambioSap`, `TareaCorreoRequerimientos` y `TareaRevisionEsquema` si `tareas.habilitadas=true` (`config/StartupListener.java:31-42`). `TareaCuotasSocios` revisa cada 30 minutos, corre una vez al día después de las 02:00 de Lima y solo si el interruptor `ABPSI10 225 = 'S'` (`tarea/TareaCuotasSocios.java:27-28,51-59,71-89`).

---

## 3. Flujo de creación individual

### 3.1 Dos contratos distintos

| Aspecto | Legacy SOC | Integración Afiliaciones |
|---|---|---|
| Ruta | `POST /cuotas-socios/asociados/{socio}/nueva-cuota` | `POST /integraciones/afi/cuotas-socios/asociados/{socio}/nueva-cuota` |
| Entrada | Solo el `SocCod` de la ruta | `idempotencyKey` (obligatoria) + campos esperados opcionales |
| Idempotencia | **No** | Sí, vía `ATLOG10` (`IDEMP:<key>\|…`) |
| Revalidación | No aplica | `validarEsperado` compara período, año, importe, moneda y tipo |
| Evidencia | `CuotasSocioResource.java:309-317`; `AsociadoCuotaService.java:166-169`; `ProcesoCuotasService.java:524-538` | `IntegracionCuotasSocioResource.java:39-67`; `ProcesoCuotasService.java:421-458,469-511` |

### 3.2 Secuencia real (individual)

1. **Vista previa** (`GET .../preview` o `GET /cuotas-socios/asociados/{socio}`): `ProcesoCuotasService.planNueva` con `bloquear=false` (`ProcesoCuotasService.java:312-364,514-516`).
2. **Confirmación**: `crearCuotaSocio` abre transacción, llama `crearCuotaSocioEn`, hace commit (`ProcesoCuotasService.java:524-538`).
3. **Bloqueo del socio**: `repo.renovacion(c, cod, true)` con `UPDLOCK, HOLDLOCK` (`ProcesoCuotasRepository.java:90-105`).
4. **Cálculo del período**: `inicio = ultimoFin + 1 día`, `fin = inicio + 1 año − 1 día`, `anio = inicio.getYear()` (`ProcesoCuotasService.java:395-396`, y `337-340` en la vista previa).
5. **Datos de la cuota**: `monto = ultimoImporte` (o 0), `monCod = ultimaMoneda` (o `S/.`), `tipo = estado actual` (`ProcesoCuotasService.java:397-399`). No se consulta la tarifa para fijar el importe.
6. **Inserción**: `insertarCuota` numera `SocPagIte = MAX+1`, inserta `AMSOC30`, crea 1–2 líneas `ATESR10` y enlaza `SocParRIte/SocParRIte2` (`ProcesoCuotasService.java:296-305`; `SocioRepository.java:281-295,374-400`; `AsociadoService.java:423-460`).
7. **Auditoría**: `ATLOG10` con acción `CUOTAS_NUEVA` o `CUOTAS_NUEVA_INTEGRACION` (`ProcesoCuotasService.java:400-407`).

### 3.3 Qué ingresa el usuario y qué calcula el SIE

| Dato | Origen |
|---|---|
| Asociado (`SocCod`) | Usuario (selección) |
| Período inicio/fin | **Calculado** desde la última cuota |
| Año | **Calculado** desde el inicio |
| Importe | **Copiado** de la última cuota (individual) o **tarifa del año** (proceso) |
| Moneda | **Copiada** de la última cuota (individual) o `S/.` fijo (proceso) |
| Tipo/concepto | **Estado actual** A/E; concepto `CUOTA` |
| Número de cuota | **Calculado** `MAX(SocPagIte)+1` |
| Estado inicial / saldo | `SocPagACt=0`, `SocPagSdo=importe`, sin documento |
| Fecha de emisión | `SocPagFIns=now` (no hay campo de vencimiento en `AMSOC30`) |

**El administrador no puede modificar manualmente** importe, moneda, período ni concepto en este endpoint. Solo puede:
- elegir el socio,
- confirmar la creación,
- cargar/modificar tarifas en `ABTSO10` (pantalla separada),
- crear un asociado nuevo con importes modificables (flujo de alta, no de generación).

Evidencia: `ProcesoCuotasService.java:312-364,382-415`; `NuevaCuotaResponse.java`; `QuotaCreationModal.tsx:122-143`.

### 3.4 Reglas y mensajes

`planNueva` (`ProcesoCuotasService.java:312-364`) produce estos motivos:

| Condición | Mensaje / resultado |
|---|---|
| No existe el socio | `No existe el asociado` (404) |
| Estado distinto de A/E | `Solo los socios Activos o Estudiantes tienen cuota` |
| Sin cuota `C` previa | `No tiene una cuota anterior en la que basarse` |
| >3 sin pagar (no anticipada) | `Tiene mas de 3 cuotas sin pagar: pasa a Separado y no se le crea cuota` |
| Anticipada con ≥3 sin pagar | `Ya tiene cuota hasta … y N cuotas sin pagar: otra cuota anticipada lo dejaría con más de 3…` |
| Activo con importe >0 sin tarifa del año | `No hay tarifa oficial de socios para el año …` |
| Activo con importe que no coincide con tarifa | `El importe de su última cuota … no coincide con la tarifa …` |
| Integración con condiciones cambiadas | `Las condiciones de la cuota cambiaron desde la vista previa…` (409) |

Además, la inserción puede fallar si no hay tarifa al resolver el servicio de un Activo con importe (`AsociadoService.java:494-508`).

### 3.5 Duplicados e idempotencia

- **El endpoint legacy no evita duplicados por doble clic o reintento.** Cada llamada avanza un período y crea una cuota nueva. La única protección es la confirmación de la UI.
- La **integración** exige clave `[A-Za-z0-9_-]{16,80}` y reutiliza `ATLOG10` para detectar una clave ya confirmada, devolviendo la cuota existente (`ProcesoCuotasService.java:421-458,484-511`). Si la clave se usó para otro socio responde 409.
- **Debilidad:** la idempotencia se persiste como texto en `ATLOG10` (detalle recortado a 500 caracteres; `LogSeguridadRepository.java:26-39`), sin tabla dedicada ni índice único. Funciona en la práctica porque el prefijo cabe en 500 y el lock del socio serializa, pero no es una garantía de esquema.
- **Precisión (MIGRATION-00):** una **clave nueva no debe crear automáticamente otra obligación** si la intención y el período son los mismos. Hoy, si el llamador omite `esperadoInicio/esperadoFin`, una clave nueva tras una creación exitosa avanza al período siguiente; si repite los esperados, `validarEsperado` responde 409 porque las condiciones cambiaron. Se propone exigir período esperado y una guarda de período (ver `docs/migration/CUOTAS-01-CONTRACT.md`).
- **Propuesta:** unicidad por `(proveedor, persona, período)` o `(SocCod, período)` y una tabla de idempotencia; no crear una segunda obligación para el mismo período por el solo hecho de usar otra clave.

---

## 4. Reglas de elegibilidad verificadas

### 4.1 Estados reales

Distribución de `AMSOC10.SocStatus` en la base local (solo lectura):

| `SocStatus` | Significado (contrato) | Socios |
|---|---|---:|
| `A` | Activo | 2.803 |
| `E` | Estudiante | 3.725 |
| `X` | Separado | 4.683 |
| `R` | Renunciante | 566 |
| `F` | Fallecido | 328 |
| `U` | Anulado | 299 |
| `V` | Vitalicio | 123 |
| `H` | Honorario | 8 |
| `T` | Adherente (persona) | **0 en esta base** |

Evidencia: consulta `SELECT SocStatus, COUNT(*) FROM dbo.AMSOC10 GROUP BY SocStatus`; catálogo en `docs/ASOCIADOS-CONTRATO.md:197-213`.

**Categorías que no existen como estado persistido:** “suspendido”, “inactivo”, “recién incorporado”, “reincorporado”. Se derivan de otros datos (fechas, múltiples `SocCod`) o no aplican. “Vitalicio” = `V`; “fallecido” = `F`; “adherente” es una **empresa** en `AMSAD10`, no un `AMSOC10` con `T` (ver `docs/ADHERENTES-DISENO.md`).

### 4.2 Comportamiento por categoría

| Categoría | ¿Genera cuota individual? | Evidencia |
|---|---|---|
| Activo (`A`) | Sí, si tiene cuota `C` previa y ≤3 sin pagar | `ProcesoCuotasService.java:318-355` |
| Estudiante (`E`) | Sí, misma regla; importe copiado (puede ser 0) | Ídem |
| Vitalicio (`V`) | **No** | Solo A/E (`:318-319`) |
| Honorario (`H`) | **No** | Ídem |
| Adherente (`T`/empresa) | **No**; módulo aparte `AMSAD10/20/30` | `AdherenteService.java`; `docs/ADHERENTES-DISENO.md` |
| Separado (`X`) | **No** | Ídem |
| Renunciante (`R`) | **No** | Ídem |
| Fallecido (`F`) | **No** | Ídem |
| Anulado (`U`) | **No** | Ídem |
| Sin cuota `C` histórica | **No** (10 socios A/E en la base) | `ProcesoCuotasService.java:320-321` |
| Recién incorporado | Sí, si el alta ya creó inscripción + cuota | `docs/CUOTAS-ASOCIADOS-PRD.md` §27 |
| Reincorporado | Recibe **nuevo `SocCod`** con inscripción + cuota; el código anterior no se toca | `docs/CUOTAS-ASOCIADOS-PRD.md` §27.1 |

> **Identidad con múltiples `SocCod` (MIGRATION-00):** una persona puede tener varios `AMSOC10` (346 personas en la base local). El SIE resuelve por documento tomando el **último `SocCod`** (`SocioRepository.buscarPorDocumento`). Afiliaciones evita vincular dos códigos a la misma persona (`SieActiveCodeSyncService`: `CONFLICT_PERSON_ALREADY_LINKED`) y la creación exige **un solo** código (`QuotaCreationService:145-154`); por eso un reincorporado con dos códigos queda bloqueado con `AMBIGUOUS_INSTITUTIONAL_CODE` hasta definir la regla de código vigente. Es una decisión de negocio, no un dato inventado.

### 4.3 Comportamiento con N cuotas pendientes

“Sin pagar” = `SocPagTip='C' AND SocPagSdo>0 AND RTRIM(ISNULL(SocPagDPv,''))=''` (`GeneracionCuotasRepository.java:48-50`).

| N | Individual (no anticipada) | Individual (anticipada) | Proceso diario | Servicio masivo |
|---|---|---|---|---|
| 0 | Crea | Crea | Crea | Genera servicio |
| 1 | Crea | Crea | Crea | Genera |
| 2 | Crea | Crea | Crea | Genera |
| 3 | Crea | **No crea** | Crea | Genera |
| ≥4 | **No crea; pasa a Separado** | **No crea** | **No crea; lo separa** | **Excluye** |

Evidencia: `ProcesoCuotasService.java:326-335`; `ProcesoCuotasService.java:277-279`; `GeneracionCuotasRepository.java:45,65-67,119-126`; `GeneracionCuotasService.java:198-202`.

**No se debe asumir equivalencia con el carnet virtual.** En Afiliaciones el carnet usa resúmenes de cuotas/perfil (`MembershipSieQuotaSummary`, `docs/wallets/CARD-WALLET.md`), pero sus reglas de elegibilidad no son las de generación y no se auditaron como equivalentes.

---

## 5. Períodos, secuencia y numeración

### 5.1 Reglas

| Pregunta | Respuesta verificada |
|---|---|
| ¿Período anual, mensual o configurable? | **Anual**; no hay período mensual. `fin = inicio + 1 año − 1 día` (`ProcesoCuotasService.java:280-281,395-396`) |
| ¿Cómo se determina el año? | Año del **inicio** del período (`:282`) |
| ¿Se pueden generar años anteriores? | No por encadenamiento: el inicio es siempre `últimaFin+1`. Solo se “recupera” un atraso avanzando un período por corrida |
| ¿Se pueden generar años futuros? | **Sí**, individualmente sin límite práctico (si ≤3 pendientes) y el proceso hasta el 31-dic del año en curso (`fechaLimite`, `:78-80`) |
| ¿Se permiten saltos? | No: no hay selección de período; siempre el siguiente |
| ¿Más de una cuota por año? | **Sí es posible** si el período no calza con el año calendario: 2 socios con 4 filas `C` en el mismo `SocPagAni` en la base local. Compartir año **no implica duplicado**: pueden ser períodos anuales distintos |
| ¿Cuota de incorporación? | `SocPagTip='I'`, sin período (`1753-01-01`), creada por el alta |
| ¿Cuotas extraordinarias? | Existe `SocPagTip='5'` (224 filas, importe 0, 2019-2026) **no documentada** y no generada por este módulo |
| ¿Reincorporación? | `SocPagTip='R'` (3 filas) no generada por este módulo; el reingreso crea nuevo `SocCod` con `I`+`C` |
| ¿Cuotas proporcionales? | El **importe de la cuota no se prorratea**; el prorrateo ocurre en las **líneas de servicio** cuando el período cruza el 31-dic (`AsociadoService.java:432-458`) |
| ¿Cambio de año? | El período anual puede cruzar el 31-dic; el servicio se parte en dos líneas (año original y año+1) |
| ¿Falta tarifa futura? | El proceso omite la cuota con motivo; el individual bloquea al Activo con importe (`ProcesoCuotasService.java:284-291,346-355`) |

### 5.2 Numeración y concurrencia

| Secuencia | Mecanismo | Evidencia |
|---|---|---|
| `SocPagIte` (ítem de cuota por socio) | `MAX+1` con `UPDLOCK, HOLDLOCK` sobre `AMSOC30` del socio | `SocioRepository.java:281-295` |
| `ParRItem` (ítem de servicio) | `MAX+1` con `UPDLOCK, HOLDLOCK` por `EntCod` | `ServicioSocioRepository.java:81-99` |
| `VouENro` | Correlativo por `TipEvCod`+`EvenCod` | `docs/ASOCIADOS-CONTRATO.md:38-44` |
| `DocGNro` | Correlativo por serie | `docs/ASOCIADOS-CONTRATO.md:99-103` |
| Proceso completo | `sp_getapplock` exclusivo por base | `ProcesoCuotasRepository.java:183-200` |
| Socio | `UPDLOCK, HOLDLOCK` sobre `AMSOC10` | `ProcesoCuotasRepository.java:68-76,90-105` |
| Corrida manual | `AtomicBoolean EN_CURSO` en memoria + lock SQL | `ProcesoCuotasService.java:62,165-186` |

**Riesgos de concurrencia:**
- No existe restricción única de base sobre `(SocCod, SocPagAni, SocPagTip)`; la protección es el lock de aplicación. Dos procesos que no respeten el lock podrían duplicar.
- La numeración `MAX+1` depende de locks de rango; si una transacción falla y otra leyó el máximo antes del rollback, puede reutilizar un número (no hay secuencia atómica).
- La idempotencia de integración usa `ATLOG10`, no una tabla con clave única.
- El flag `EN_CURSO` es local al nodo; con varias instancias el lock SQL es la única barrera real (correcto, pero el 409 de UI puede no reflejar corridas de otro nodo).

---

## 6. Tarifas (`ABTSO10`)

### 6.1 Estructura y contenido

| Columna | Uso |
|---|---|
| `TarAnno` (smallint, PK) | Año de la tarifa |
| `TarMontAct` / `TarMonAct` | Importe y moneda del Activo |
| `TarMontCol` / `TarMonCol` | Importe y moneda del Activo colaborador (opcional) |
| `TarMontEst` / `TarMonEst` | Importe y moneda del Estudiante |
| `TarMontEG` / `TarMonEG` | Otra categoría, **sin uso** en el SIE; se copia del año más reciente al insertar |

Evidencia: `TarifaSocioRepository.java:20-21,70-89`; catálogo SQL. La base local tiene **29 filas (1999–2027)**: Activo 150 en todos los años; Colaborador 50 (1999–2010), 75 (2011–2019 y 2021–2027), nulo en 2020; Estudiante 50 (1999–2023) y 0 (2024–2027).

### 6.2 Reglas verificadas

| Regla | Evidencia |
|---|---|
| Una tarifa por año (PK `TarAnno`); no hay vigencias parciales | Catálogo: `PK__ABTSO10` sobre `TarAnno` |
| Moneda siempre `S/.` en el mantenimiento | `TarifaSocioRepository.java:20,82-87` |
| Activo > 0; colaborador opcional y ≤ Activo; estudiante ≥ 0 | `TarifaSocioService.java:170-190` |
| No se elimina el año actual/pasado ni un año con cuotas | `TarifaSocioService.java:142-159` |
| No hay descuentos/exoneraciones salvo 0 (cortesía) y colaborador | `TarifaSocioService.java:184-188`; `AsociadoService.java:436-439` |
| No hay prorrateo en la tarifa; el prorrateo es de líneas de servicio | `AsociadoService.java:432-458` |
| Cambios históricos de importe no se versionan; solo queda `ATLOG10` | `TarifaSocioService.java:119-138` |
| Si no hay tarifa del año, el proceso omite y el individual bloquea | `ProcesoCuotasService.java:284-291,346-355` |

### 6.3 Mecanismo de selección: ¿tarifa o última cuota?

- **Individual:** copia el **importe, moneda y tipo de la última cuota**; para un **Activo con importe >0** exige que ese importe coincida con `TarMontAct` o `TarMontCol` del **año nuevo** (`ProcesoCuotasService.java:341-355`). No toma el importe de la tarifa.
- **Proceso diario/automático:** usa la **tarifa del año** (`TarMontAct`, `TarMontCol` si la última cuota coincidía con colaborador, `TarMontEst`) (`ProcesoCuotasService.java:284-292,544-556`). Fuerza moneda `S/.` (`:292`).
- **Servicio de una cuota existente (masivo):** toma el importe de la cuota y resuelve `SerCod` comparando con la tarifa del año (estándar vs colaborador); si no coincide, omite (`AsociadoService.java:489-508`).
- **Alta de asociado:** el importe lo puede modificar el usuario, pero debe coincidir con la tarifa estándar o de colaborador para un Activo (`docs/CUOTAS-ASOCIADOS-PRD.md` §27).

**Conclusión:** conviven dos mecanismos. El individual **replica la última cuota** (y valida tarifa), mientras el automático **usa la tarifa vigente**. Esto produce divergencia si la tarifa cambia entre años o si la última cuota fue en dólares (el proceso crea en soles).

### 6.4 ¿Debe migrarse Tarifas antes de independizar la generación?

**Sí.** La generación (automática y resolución de servicio) depende de `ABTSO10`; sin una fuente de tarifas propia y consistente, Afiliaciones no puede calcular importes ni resolver `SerCod` de forma equivalente. Tarifas debe ser una fase previa o parte de la misma fase de la generación nativa (ver §14).

---

## 7. Modelo de datos y dependencias

### 7.1 Tablas principales

| Tabla | Propósito | PK | Relaciones / índices | Notas |
|---|---|---|---|---|
| `AMSOC10` | Cabecera del socio | `OrgCod, SocCod` | Índices `AMSOC16(SocEpeCod)`, `AMSOC17(SocEnvPaiC)` | Estado, persona, empresa, `SocFFMem`, claves web, auditoría |
| `AMSOC30` | Cuotas/inscripciones del socio | `OrgCod, SocCod, SocPagIte` | Índice `IAMSOC30(MonCod)` | `SocPagTip` (I/C/R/5), importe, abonado, saldo, período, documento |
| `ABTSO10` | Tarifa oficial por año | `TarAnno` | — | Activo, colaborador, estudiante, EG |
| `ATESR10` | Servicios/requerimientos | `TipEvCod, EvenCod, EntTip, EntCod, ParRItem` | Índices `ATESR12/15/16/18/19/1A/1C/1D` | Cuota = `TipEvCod=4, EvenCod=1, TipSerCod=28, EntTip='P'`; `ParRStaFac` N/V/F |
| `ATLOG10` | Bitácora de acciones sensibles | `LogId` | Índice `IX_ATLOG10_Evento` | No es tabla GeneXus; auditoría de cuotas |

Evidencia: catálogo SQL Server (`INFORMATION_SCHEMA`, `sys.indexes`). **No hay claves foráneas** entre `AMSOC10/AMSOC30/ABTSO10/ATESR10`; la integridad es de aplicación. **No hay triggers** sobre estas tablas (consulta a `sys.triggers` vacía). **No hay defaults** declarados en estas tablas (consulta a `sys.default_constraints` vacía).

### 7.2 Procedimientos y dependencias

- El código Java usa **SQL directo** para generar; no invoca los procedimientos legacy de cuotas.
- Existen procedimientos legacy que referencian estas tablas: `corp_BuscaSocio`, `corp_PagoUnico`, `corp_Servicio`, `corp_VoucherDetalle`, `spupdATESR10`, `corp_EliminaSIE` y la función `fu_registro_dias`. No son usados por el flujo Java de cuotas; deben considerarse en la migración.
- El proceso usa `sp_getapplock` / `sp_releaseapplock` (`ProcesoCuotasRepository.java:183-200`).
- Dependencias de catálogo: `AMSRV10` (resolución de `SerCod`), `ATSRV20` (datos contables/SAP por `SerCod`), `ABPSI10` (interruptor 225 y series), `AMEPE10` (persona), `AMEMP10` (empresa del socio).
- Dependencias de facturación: `ATVOE10/20`, `ATDOG10/20` (voucher/documento), SAP.

### 7.3 Qué escribe exactamente la generación

Por cada cuota creada:
1. `INSERT AMSOC30` con `OrgCod='001'`, `SocCod`, `SocPagIte`, `SocPagICu=monto`, `SocPagAni`, `SocPagFPa=0`, `SocPagSta=0`, `SocPagACt=0`, `SocPagSdo=monto`, `SocPagDTi=''`, `SocPagDPv=''`, `SocPagDNu=0`, `MonCod`, `SocPagTip='C'`, `SocPagFIMem`, `SocPagFFMem`, auditoría de inserción (`SocioRepository.java:374-400`).
2. `INSERT ATESR10` 1–2 líneas con `ParRStaFac='N'`, importe prorrateado, datos contables/SAP de `ATSRV20` (`ServicioSocioRepository.java:107-159`).
3. `UPDATE AMSOC30 SET SocParRIte=?, SocParRIte2=?` para enlazar (`GeneracionCuotasRepository.java:234-243`).
4. `INSERT ATLOG10` con `CUOTAS_NUEVA` / `CUOTAS_PROCESO` / `CUOTAS_SERVICIOS` (`ProcesoCuotasService.java:400-407`; `GeneracionCuotasService.java:174`).

**No modifica:** `AMSOC10` (ni `SocFFMem`, ni `SocStatus` salvo el paso explícito a Separado), saldos de cabecera, historial financiero, líneas de servicio de otras cuotas, ni emite comprobantes. **No crea** voucher ni documento.

### 7.4 Transacciones y errores parciales

- Individual: una transacción; rollback total si falla (`ProcesoCuotasService.java:524-538`).
- Masivo de servicios: **una transacción por cuota**; si una falla se omite con motivo y se continúa (`GeneracionCuotasService.java:150-167`).
- Proceso diario: **una transacción por socio**; separa en otra transacción; el resumen queda en `ATLOG10`; un fallo no revierte a los socios ya procesados (`ProcesoCuotasService.java:219-256`).
- Facturación grupal/individual: un voucher por transacción; puede haber éxito parcial entre vouchers (`docs/CUOTAS-ASOCIADOS-PRD.md` §4.3, §10).
- Por tanto, **no hay atomicidad global** de una corrida; la reconciliación debe tolerar estados parciales.

### 7.5 Vías de escritura de cuotas (MIGRATION-00)

| Vía | Sistema / evidencia | Qué escribe | ¿Comparte `siemax3`? |
|---|---|---|---|
| GeneXus legacy (generación por tandas) | Externo; el PRD indica que el usuario lo apagó (`docs/CUOTAS-ASOCIADOS-PRD.md` §14-15) | `AMSOC30`, `ATESR10` | Sí (misma base) |
| Alta/renovación con pago | `AsociadoResource` → `AsociadoService` (sistema `ASO`) | `AMSOC30` (`I`/`C`), `ATESR10`, `ATVOE10/20`, `ATDOG10/20`, `AMSOC10.SocFFMem`, saldos | Sí |
| Alta de asociado desde SOC | `AsociadoAltaService` (`POST /cuotas-socios/asociados`) | `AMSOC10`, `AMSOC30` (`I`+`C`), `ATESR10`, `ATLOG10` | Sí |
| Reincorporación | `AsociadoAltaService` con `reingreso=true` | Nuevo `SocCod` + `I`+`C` + servicios; no toca el código anterior | Sí |
| Creación individual legacy | `CuotasSocioResource` → `ProcesoCuotasService` | `AMSOC30` (`C`), `ATESR10`, enlace, `ATLOG10` | Sí |
| Creación individual integración | `IntegracionCuotasSocioResource` | Ídem + idempotencia en `ATLOG10` | Sí |
| Proceso automático | `TareaCuotasSocios` → `ProcesoCuotasService` | Ídem + separación (`AMSOC10.SocStatus='X'`) | Sí |
| Generación masiva de **servicios** | `GeneracionCuotasService` | `ATESR10`, `AMSOC30.SocParRIte/SocParRIte2`, `ATLOG10` (no crea cuota) | Sí |
| Pagos / documentos / anulaciones | `DocumentoRepository`, `AnulacionVoucherRepository`, `TareaPagosSap` | `AMSOC30.SocPagACt/Sdo/DTi/DPv/DNu/DFc`, `AMSOC10.SocFFMem`, `ATVOE10/20`, `ATDOG10/20` | Sí |
| Afiliaciones (orquestador) | `QuotaCreationService` | No escribe en `siemax3`: crea vía API SIE y sincroniza su PostgreSQL | **No** (base propia) |

**Regla:** “generación masiva de servicios” completa `ATESR10` de cuotas existentes; “generación masiva de nuevas cuotas” **no existe** hoy como tal en SIE. El proceso diario crea cuotas de a una por socio. No confundir ambas.

---

## 8. Resultados del perfilamiento histórico (base local `siemax3`)

> Consultas de solo lectura. Cifras de la base local restaurada; no representan producción. No se expone PII.

### 8.1 Volúmenes

| Métrica | Valor |
|---|---:|
| Filas `AMSOC30` | 87.981 |
| Cuotas `C` | 82.448 (11.503 socios) |
| Inscripciones `I` | 5.306 (5.306 socios) |
| Reingresos `R` | 3 |
| Tipo `5` (no documentado) | 224 |
| Socios `AMSOC10` | 12.535 |
| Socios con alguna cuota | 11.516 |
| Socios sin cuotas | 1.021 (A/E sin `C`: 10) |
| Personas con múltiples `SocCod` | 346 |
| Filas `ATESR10` tipo 28 (evento 4/1) | 46.210 |

### 8.2 Distribución por moneda y tipo de membresía actual

| Moneda | Filas |
|---|---:|
| `S/.` | 65.534 |
| `US$` | 22.442 |
| vacío | 3 |
| `2` (inválido) | 2 |

| Estado actual del socio | Cuotas `C` | Socios | Importe S/ |
|---|---:|---:|---:|
| X (Separado) | 31.528 | 4.144 | 2.953.342,68 |
| A (Activo) | 23.159 | 2.793 | 3.143.340,50 |
| E (Estudiante) | 13.187 | 3.725 | 32.800,00 |
| F (Fallecido) | 5.719 | 197 | 292.445,50 |
| V (Vitalicio) | 5.393 | 123 | 262.431,00 |
| R (Renunciante) | 3.117 | 513 | 335.347,00 |
| H (Honorario) | 345 | 8 | 11.575,00 |

### 8.3 Estado contable y saldos

| Métrica | Valor |
|---|---:|
| Cuotas `C` pendientes (saldo > 0 y sin documento) | 20.920 |
| Cuotas `C` facturadas (con documento) | 34.464 |
| Cuotas `C` pagadas (saldo ≤ 0 e importe > 0) | 45.217 |
| Saldo negativo | 0 |
| **Saldo inconsistente** (`Sdo ≠ ICu − ACt` > 0,009) | **4.282** |
| Abonado inválido (`ACt < 0` o `ACt > ICu`) | 0 |
| Importe mínimo / máximo `C` | 0 / 540 |
| Valores distintos de importe (S/) | 14 |
| Valores distintos de importe (US$) | 11 |

La inconsistencia de saldo se concentra en 2018 (1.874 filas) y 2019 (1.811); 3.738 filas tienen diferencia > 50. Es un riesgo de datos históricos, no necesariamente del código actual.

> **Precisión (MIGRATION-00):** “pendiente” en esta tabla = saldo > 0 **y** sin documento; no debe confundirse con “sin documento” (estado de facturación). Una cuota puede estar sin documento y no tener saldo (cortesía), o tener documento y saldo (pago parcial/anulado). Afiliaciones usa `accounting_status` a partir de `estadoContable` (documento), no del saldo (`QuotaNormalizer.ts:149-155`). No se deben comparar ambos “pendientes” directamente.

### 8.4 Calidad de períodos y cuotas repetidas por año

| Métrica | Valor |
|---|---:|
| Período con fin < inicio | 0 |
| Año de cuota ≠ año del inicio | 37 |
| Período nulo o centinela (1753) | 1 |
| Socios con >1 cuota `C` en el mismo año (**no implica duplicado**) | **2** (4 filas) |
| Socios con períodos solapados | **18** |

> Compartir `SocPagAni` no es evidencia de duplicado: dos cuotas pueden cubrir períodos anuales distintos que caen en el mismo año calendario. La duplicación solo se confirma con identidad + período solapado + misma obligación, que es lo que debe resolver la conciliación.

### 8.5 Tarifas y servicios

| Métrica | Valor |
|---|---:|
| Cuotas `C` de A/E sin fila de tarifa del año | **141** |
| Cuotas `C` de A cuyo importe no coincide con `TarMontAct`/`TarMontCol` | **2.293** |
| Cuotas `C` de E cuyo importe no coincide con `TarMontEst` | **5.457** |
| Cuotas `C` con enlace a servicio (`SocParRIte>0`) | 36.291 |
| Cuotas `C` sin enlace a servicio | **46.157 (56,0 %)** |

La falta de coincidencia es esperable en parte por la historia: `ABTSO10` solo tiene 29 filas con importes planos (Activo 150), mientras la base conserva importes históricos distintos (p. ej. 0, 50, 75, 100? y hasta 540). **No se corrigió nada.**

### 8.6 Morosidad y deuda

| Métrica | Valor |
|---|---:|
| Socios A/E con >3 cuotas sin pagar (separables) | **2.484** |
| Socios A/E sin historial de cuota `C` | 10 |
| Socios cuyo `SocFFMem` ≠ fin de su última cuota `C` | 6.541 |

El desfase de `SocFFMem` es coherente con la regla “solo se actualiza al pagar”; se documenta como riesgo de interpretación, no como error de generación.

### 8.7 Hallazgos de datos atípicos

- `SocPagTip='5'`: 224 filas, importe 0, años 2019–2026. **No hay documentación** de este tipo en el código; no lo genera este módulo.
- `SocPagTip='R'`: 3 filas. El reingreso documentado crea un `SocCod` nuevo con `I`+`C`, no `R`.
- Códigos de moneda inválidos (`2`, vacío): 5 filas. La normalización local solo admite `S/` y `US$` (`QuotaNormalizer.ts:12,142-147`), por lo que estas filas no deberían importarse o deben mapearse.

---

## 9. Estado actual de Afiliaciones

### 9.1 Arquitectura del módulo Cuotas

`modules/afiliaciones/quotas` sigue el patrón View → API/Service → Repository → Prisma:

| Capa | Archivos representativos |
|---|---|
| Views/Components | `Views/QuotasWorkspace.tsx`, `Components/QuotasAssociatesView.tsx`, `QuotasAssociateDrawer.tsx`, `QuotaCreationModal.tsx`, pestañas Resumen/Histórico/Incidencias/Sincronizaciones |
| Services | `QuotaSyncService`, `QuotaCreationService`, `QuotaSieClient`, `QuotaNormalizer`, `QuotaIngestionService`, `QuotaIdentityResolver`, `QuotaUniverseService`, `QuotaDashboardService`, `QuotaHistoryService`, `QuotaIncidenceService`, `QuotaExportService`, `QuotaFinancialSummaryService`, `QuotaMembershipCategorySync`, `PostgresQuotaSyncLock` |
| Repositories | `PrismaQuotaRepository`, `PrismaQuotaSyncRepository`, `PrismaQuotaSyncItemRepository`, `PrismaQuotaUniverseRepository`, `PrismaQuotaAdminRepository`, `PrismaQuotaPadronRepository`, `PrismaQuotaPortabilityRepository` |
| API | `app/api/afiliaciones/quotas/{summary,associates,history,incidences,sync-runs,export.xlsx}` y `associates/[personId]/new-quota` |

### 9.2 Modelo Prisma

| Modelo | Campos clave | Evidencia |
|---|---|---|
| `AssociateQuota` | `sourceKey` único, `sourcePayloadHash`, `concept`, `quotaNumber`, `year`, `currency`, `amount`, `accountingStatus`, `membershipType`, `paidAt`, `periodStart/End`, `receiptSerie/Number`, `isPresentInLastSuccessfulSync`, `first/lastSeenAt`, `personId` | `prisma/schema.prisma:1826-1863` |
| `QuotaSyncRun` | `status`, `scope`, contadores, `checkpoint`, `summary` | `:1865-1892` |
| `QuotaSyncItem` | `syncRunId`, `personId`, `institutionalCode`, `identityHash`, `status`, `attempts`, `errorCode` | `:1894-1919` |

Migración: `prisma/migrations/20261118120000_add_associate_quotas/migration.sql` (tablas `associate_quotas`, `quota_sync_runs`, `quota_sync_items`; índices únicos y FKs).

**Limitación estructural:** el espejo no tiene `balance`, `paidAmount`, `documentType`, `documentDate` ni el detalle de `SocPagACt/SocPagSdo`; solo `amount`, `accountingStatus`, `paidAt` y `receiptSerie/Number`. Por eso no puede reconstruir deuda ni pagos parciales.

### 9.3 Flujo de creación individual en Afiliaciones

1. **Permiso:** `requireApiPermission("create", "quotas")` (`new-quota/route.ts:29`).
2. **Rate limit:** 10/min para crear y 30/min para preview (`:42-46`).
3. **Validación de entrada:** `idempotencyKey` 16–80 `[A-Za-z0-9_-]` (`QuotaCreationService.ts:30-32`).
4. **Resolución de identidad local:** persona → `sieAssociateRecords` con `externalCode` no vacío (no exige `linkStatus=LINKED`), sin `CONFLICT`, sin discrepancia de documento; exige **un solo** código (`:145-154`). Para reincorporados (346 personas con múltiples `SocCod` en SIE) esto produce 409 hasta definir el código vigente. Ver §4.2 y contrato CUOTAS-01.
5. **Vista previa en SIE:** `GET .../preview` (`:166-172`).
6. **Creación en SIE:** `POST .../nueva-cuota` con `idempotencyKey` y campos esperados (`:90-102`).
7. **Sincronización local posterior:** `QuotaSyncService.run({ mode: "PERSON", ... })`; si falla o hay lock, la cuota ya creada queda `PENDING` (`:174-192`).
8. **Auditoría local:** `auditLog` con `QUOTA_INDIVIDUAL_CREATE` o `..._REPLAYED`, `institutionalCode`, clave, período, importe, moneda, `syncStatus` (`:194-219`).
9. **UI:** modal con vista previa, aviso de cuota anticipada, confirmación, manejo de `SIE_OPERATION_UNCERTAIN` y reintento con la misma clave (`QuotaCreationModal.tsx:52-97,131-175`).

### 9.4 Feature flag y botón

- Flag `QUOTA_CREATE_ENABLED`: deshabilitado por defecto en `.env.example`; **`true` en `.env.local` local**.
- El backend lo exige con `assertQuotaCreationEnabled` (`QuotaCreationConfig.ts:16-20`; `QuotaCreationService.ts:122-126`).
- El botón **“+ Crear cuota”** se muestra solo si `canCreateQuota` (flag && permiso) y el asociado tiene código institucional (`QuotasAssociateDrawer.tsx:203-209`).
- La página calcula `canCreateQuota = isQuotaCreationEnabled() && hasPermission("create","quotas")` (`app/(workspace)/intranet/eventos/cuotas/page.tsx:13`).

### 9.5 Datos locales de Afiliaciones

| Métrica | Valor |
|---|---:|
| `associate_quotas` | 89.995 |
| `source_key` distintos | 89.995 (0 duplicados) |
| Códigos institucionales distintos | 11.158 |
| Cuotas sin `person_id` | 0 |
| Cuotas ausentes en la última sync | 0 |
| Concepto/estado/moneda | INSCRIPCIÓN: FACTURADO S/ 3.629, US$ 345, PENDIENTE S/ 1.252, US$ 210; CUOTA: FACTURADO S/ 29.089, US$ 4.916, PENDIENTE S/ 35.734, US$ 14.820 |
| Tipo de membresía | Activo 47.877; Estudiante 32.888; Fallecido 3.522; Vitalicio 2.851; Separado 2.475; Honorario 212; Renunciante 170 |
| `quota_sync_runs` | 10 SUCCEEDED, 1 PARTIAL |
| Corrida FULL (id 5) | 11.440 asociados, 75.172 insertadas, 14.819 sin cambio |
| `quota_sync_items` | 11.826 SUCCEEDED, 233 NOT_FOUND, 7 FAILED (`INVALID_YEAR`), 1 NO_DATA |
| Última sincronización | 2026-12-03 14:53 |

**Observación financiera:** el `accountingStatus=PENDIENTE` local significa “sin documento”, no “saldo pendiente”. Por eso Afiliaciones reporta 50.554 cuotas `CUOTA` pendientes, mientras SIE reporta 20.920 cuotas `C` con saldo y sin documento. No son métricas equivalentes y no deben compararse directamente.

> **Snapshot (MIGRATION-00):** las bases locales de SIE y Afiliaciones **no necesariamente** corresponden al mismo corte. Diferencias como 87.981 vs 89.995 **no son evidencia de pérdida ni duplicación** por sí mismas; solo la conciliación por clave (`OrgCod+SocCod+SocPagIte`) sobre la misma foto puede clasificarlas. La conciliación debe declarar explícitamente el corte de cada fuente. Ver `docs/migration/RECONCILIATION-DESIGN.md`.

### 9.6 CUOTAS-01: trazabilidad

No existe en el repositorio un artefacto, documento, rama o commit con el identificador **`CUOTAS-01`**. El trabajo equivalente identificable es:
- commit `0f0a2e9` “feat(afiliaciones): nueva estructura (SIE link, cuotas, export, asociados)”;
- commit `0c5093e` (snapshot);
- módulo `modules/afiliaciones/quotas` y la migración `20261118120000_add_associate_quotas`;
- correcciones `b02bdf4`/`4600750` “reconciliar categoría SIE de reincorporados”.

Se audita la funcionalidad implementada, no un contrato formal inexistente.

### 9.7 Completas / parciales / pendientes

| Funcionalidad | Estado | Evidencia |
|---|---|---|
| Espejo de cuotas SIE→PostgreSQL | **COMPLETE** | `associate_quotas`, sync FULL/BATCH/PERSON, 89.995 filas |
| Dashboard, histórico, incidencias, export, sincronizaciones | **COMPLETE** | pestañas y servicios del módulo |
| Creación individual (delegada a SIE) con idempotencia, flag, permiso y auditoría | **COMPLETE** | `QuotaCreationService`, `new-quota/route.ts`, tests |
| Motor de elegibilidad propio | **NOT_IMPLEMENTED** | Se delega en SIE |
| Tarifas propias | **NOT_IMPLEMENTED** | No hay modelo/tabla de tarifas; SIE es dueño de `ABTSO10` |
| Numeración y unicidad locales | **NOT_IMPLEMENTED** | No hay generación local; `sourceKey` es del espejo |
| Generación masiva | **NOT_IMPLEMENTED** | SIE la tiene; Afiliaciones no |
| Generación automática/scheduler | **NOT_IMPLEMENTED** | SIE la tiene; Afiliaciones no |
| Pagos, facturación, saldos | **NOT_IMPLEMENTED** (delegado) | SIE; el espejo no tiene saldo |
| Conciliación financiera | **PARTIAL** | Hay sync y contadores, pero no reconciliación de saldos/importes contra SIE |
| Reconciliación de categorías SIE | **PARTIAL** | `QuotaMembershipCategorySync`; commit de reincorporados |

### 9.8 Pruebas: ejecutadas vs no ejecutadas

- **Ejecutadas en esta auditoría (mockeadas, sin escrituras):** `QuotaCreationService.test.ts` y `new-quota/route.test.ts` → **15/15 OK**.
- **Existentes pero NO ejecutadas** (para no escribir datos): `QuotaSyncService`, `QuotaIngestionService`, `QuotaIdentityResolver`, `QuotaNormalizer`, `QuotaPaymentScope`, `QuotaAdminServices`, `QuotaFinancialSummaryService`, `QuotaExportService`, `QuotaPadronService`, `QuotaPortabilityService`, `QuotaUniverseService`, `QuotaSieClient`, `quotaFilterBar`, validadores y fixtures.
- **No ejecutadas y dependientes de base/SIE real:** pruebas de integración del backend SIE (`ProcesoCuotasServiceTest`, `GeneracionCuotasServiceTest`, `CuotaSocioServiceTest`, `CuotaSocioIndividualTest`, `AdherenteConsultaRepositoryTest`, etc.).

---

## 10. Matriz de paridad funcional

Clasificación: **COMPLETE**, **PARTIAL**, **NOT_IMPLEMENTED**, **NOT_APPLICABLE**, **BLOCKED**.

| Funcionalidad | SIE | Afiliaciones | Paridad | Evidencia | Brecha | Riesgo | Acción requerida |
|---|---|---|---|---|---|---|---|
| Creación individual de cuota | Nativa (2 endpoints) | Delegada a SIE con idempotencia | **COMPLETE** (como orquestador) | `ProcesoCuotasService`, `QuotaCreationService` | Depende de SIE | Indisponibilidad/operación incierta | Mantener flag off hasta cutover |
| Creación individual idempotente | Integración | Implementada | **COMPLETE** | `crearCuotaSocioIdempotente`, `ATLOG10` | Persistencia en log, no tabla única | Duplicado bajo concurrencia multi-nodo | Migrar a tabla de idempotencia con unique |
| Elegibilidad (A/E, estados) | Reglas duras | Delegada | **PARTIAL** | Solo A/E; `planNueva` | No hay motor local | Divergencia si se implementa sin reglas | Especificar motor y pruebas |
| Regla >3 sin pagar / Separado | Implementada | No | **NOT_IMPLEMENTED** | `MAX_CUOTAS_SIN_PAGAR=3` | Afiliaciones no separa | Deuda/estado inconsistente | Implementar o mantener en SIE |
| Cálculo de período anual | Implementado | No | **NOT_IMPLEMENTED** | `inicio=fin+1`, `fin=inicio+1año−1d` | No local | Fechas divergentes | Replicar con pruebas de borde |
| Cuotas anticipadas | Implementado (individual hasta futuro; proceso a 31-dic) | Solo muestra | **PARTIAL** | `planNueva:326-336`; `fechaLimite` | No decide | Anticipación indebida | Definir política y límites |
| Numeración `SocPagIte` | `MAX+1` con lock | No | **NOT_IMPLEMENTED** | `SocioRepository:281-295` | No hay secuencia local | Colisión/duplicado | Secuencia/unique en PostgreSQL |
| Tarifas (`ABTSO10`) | CRUD completo | No | **NOT_IMPLEMENTED** | `TarifaSocioService` | Sin modelo local | Importes incorrectos | Fase Tarifas previa |
| Resolución de tarifa vs última cuota | Dos mecanismos | No | **PARTIAL** (solo lectura) | `ProcesoCuotasService:341-355,544-556` | Divergencia individual/masivo | Importe inconsistente | Unificar regla |
| Persistencia de cuota | `AMSOC30`+`ATESR10`+`ATLOG10` | Espejo `associate_quotas` | **PARTIAL** | §7.3 | Falta saldo/abonado/documento | No conciliable | Extender contrato/espejo |
| Generación masiva de servicios | Implementada (500/2.000) | No | **NOT_IMPLEMENTED** | `GeneracionCuotasService` | — | Cuotas sin servicio | Fase masiva |
| Generación masiva de cuotas | No existe como tal (solo proceso diario) | No | **NOT_APPLICABLE** | §5, §11 | — | — | Decidir si se requiere |
| Generación automática diaria | Implementada (3.000, 1/socio) | No | **NOT_IMPLEMENTED** | `TareaCuotasSocios`, `ProcesoCuotasService` | — | Duplicación si coexisten | Cutover y apagado GeneXus |
| Separación automática >3 | Implementada | No | **NOT_IMPLEMENTED** | `GeneracionCuotasService.separar` | — | Mora no gestionada | Incluir en fase automática |
| Ciclo de vida / estados | Calculados + documento | Parcial (espejo) | **PARTIAL** | `AsociadoCuotaService:98-136` | No hay pagos/saldos | Estado financiero erróneo | Modelar estados y pagos |
| Facturación individual | Implementada | No | **NOT_IMPLEMENTED** | `CuotaSocioService.facturarSocio` | — | No se puede cobrar | Mantener en SIE o migrar después |
| Facturación grupal | Implementada | No | **NOT_IMPLEMENTED** | `CuotaSocioService.facturar` | — | Ídem | Ídem |
| Pagos / voucher / SAP | Implementados | No | **NOT_IMPLEMENTED** | `ATVOE10/20`, `ATDOG10/20` | — | — | Fuera de alcance inicial |
| Certificados | Implementados | No | **NOT_APPLICABLE** (para cuotas) | `CertificadosResource` | — | — | No mezclar |
| Carnet virtual | No es del SIE | Afiliaciones | **NOT_APPLICABLE** | `docs/wallets/CARD-WALLET.md` | Reglas distintas | Confundir elegibilidad | No reutilizar reglas de cuota |
| Reportes/Excel | Implementados | Export propio | **COMPLETE** (lectura) | `QuotaExportService`; `reporteCuotasSocio.js` | Distinta fuente | Cifras no comparables | Definir métrica única |
| Auditoría | `ATLOG10` | `auditLog` + sync | **COMPLETE** | `LogSeguridadRepository`; `QuotaCreationService.audit` | Distintos almacenes | Trazabilidad dividida | Correlacionar IDs |
| Permisos | `SOC`+escritura | `create:quotas` | **COMPLETE** (equivalente funcional) | `Secured`; seed | SIE es grueso | Acceso indebido | Revisar roles |
| Idempotencia | Integración | Implementada | **PARTIAL** | `ATLOG10` vs tabla | Sin unique de esquema | Duplicado | Endurecer |
| Concurrencia | Locks SQL + applock | Lock Postgres de sync | **PARTIAL** | `sp_getapplock`, `PostgresQuotaSyncLock` | No cubre generación nativa | Carreras | Diseñar locks/unique |
| Conciliación de saldos | No explícita | No | **NOT_IMPLEMENTED** | §8.3, §9.5 | Sin métrica común | Divergencia financiera | Fase de reconciliación |
| Migración histórica | Fuente | Espejo parcial | **PARTIAL** | `associate_quotas` | Falta saldo/documento | Pérdida de historia | Plan de migración |
| Vínculo institucional `SocCod` | `SocCod` | `sieAssociateRecords` | **COMPLETE** | `QuotaCreationService:145-154` | Depende de calidad del vínculo | Identidad errónea | Validar duplicados/conflictos |

---

## 11. Brechas funcionales

1. **No hay generación nativa en Afiliaciones.** Todo depende de SIE; no existe motor de reglas, tarifas, numeración ni scheduler local.
2. **El espejo no representa saldo ni pagos parciales.** Faltan `SocPagSdo`, `SocPagACt`, tipo/serie/número/fecha de documento. Sin esto no hay paridad financiera.
3. **Dos mecanismos de importe.** Individual copia la última cuota; automático usa la tarifa del año y fuerza `S/.`. Puede cambiar moneda/importe sin que el usuario lo vea.
4. **El endpoint legacy no es idempotente.** Un doble clic o reintento crea dos cuotas anuales.
5. **Idempotencia en `ATLOG10`.** No hay tabla/unique; el detalle se recorta a 500 caracteres.
6. **Sin unicidad de base para cuota natural.** No hay `UNIQUE(SocCod, año/período, tipo)`; la protección es de aplicación.
7. **Sin FKs ni triggers en las tablas de cuota.** La integridad y la auditoría dependen del código.
8. **Datos históricos inconsistentes.** 4.282 saldos inconsistentes, 2 socios con más de una cuota `C` en el mismo año (**no implica duplicado**), 18 solapamientos, 141 sin tarifa, 37 años desalineados, 5 monedas inválidas.
9. **Cobertura de servicio baja.** 46.157 cuotas `C` sin `ATESR10` (56,0 %), lo que impide facturarlas hasta generar el servicio.
10. **Backlog de morosidad.** 2.484 socios A/E con >3 pendientes en la foto local; la regla de separación no está reflejada por completo.
11. **Sincronización parcial.** Una corrida FULL quedó `PARTIAL`; 233 `NOT_FOUND` y 7 `INVALID_YEAR`. No hay reconciliación de faltantes.
12. **Trazabilidad CUOTAS-01.** No existe artefacto formal; no se pueden verificar criterios de aceptación contra un documento.
13. **Permisos gruesos en SIE.** `SOC`+escritura habilita creación, separación, tarifas e interruptor sin separación de funciones.
14. **Sin fecha de vencimiento en `AMSOC30`.** El vencimiento vive en el voucher (`VouEDiasVenc=7`), no en la cuota; afecta recordatorios y mora.
15. **Tipo `5` y `R` no documentados.** 224 + 3 filas sin regla funcional conocida.

---

## 12. Riesgos técnicos y financieros

| # | Riesgo | Probabilidad | Impacto | Evidencia | Mitigación propuesta |
|---|---|---|---|---|---|
| R1 | Duplicación de cuotas por doble ejecución legacy | Media | Alto | Endpoint sin idempotencia | Usar solo integración con clave; agregar unique de esquema |
| R2 | Divergencia de saldos SIE vs Afiliaciones | Alta | Alto | Espejo sin saldo/abonado; 4.282 inconsistencias | Extender contrato y reconciliar |
| R3 | Cuota creada en SIE y no reflejada localmente | Media | Medio | `syncStatus=PENDING`; corrida PARTIAL | Outbox/reintento y alerta |
| R4 | Duplicado por reintento tras timeout | Media | Alto | `SIE_OPERATION_UNCERTAIN` | Idempotencia persistente y conciliación previa |
| R5 | Importe/moneda incorrectos por regla dual | Media | Alto | Individual copia; proceso usa tarifa y `S/.` | Unificar regla y pruebas |
| R6 | Colisión de numeración `MAX+1` | Baja/Media | Alto | Sin secuencia atómica | Secuencia/unique en PostgreSQL |
| R7 | Carrera entre procesos/nodos | Media | Alto | Locks de app + applock; flag local | Unique + locks de base |
| R8 | Separación/estado erróneo por umbral | Media | Alto | 2.484 separables; regla >3 | Revalidar y auditar |
| R9 | Facturación de cuota sin servicio o ya pagada | Media | Alto | 56,0 % sin servicio; líneas sobrantes | Filtros y reconciliación |
| R10 | Pérdida de historia al migrar | Media | Alto | Sin FKs/triggers; datos atípicos | Migración por fases con respaldo y rollback |
| R11 | Acceso indebido (permiso grueso) | Media | Medio | `SOC`+escritura | Separar permisos en el módulo nativo |
| R12 | Confundir carnet/certificados con cuotas | Baja | Medio | Reglas distintas | Documentar y no reutilizar |

---

## 13. Arquitectura futura propuesta (sin implementar)

### 13.1 Principios

- Mantener el **monolito Next.js** y el patrón por dominio (`modules/afiliaciones/quotas`), sin microservicios.
- **Un solo escritor por operación.** Durante la transición, SIE sigue siendo el escritor de generación; Afiliaciones orquesta. En la fase nativa, Afiliaciones pasa a ser el escritor y SIE deja de generar.
- **Contrato explícito y versionado** para todo dato que hoy no viaja (saldo, abonado, documento, vencimiento).
- **Idempotencia y unicidad en base**, no en logs.
- **Reconciliación financiera continua** con métricas comparables.

### 13.2 Modelos de datos necesarios (PostgreSQL/Prisma)

| Modelo | Propósito | Claves/restricciones |
|---|---|---|
| `AssociateQuota` (extender) | Espejo/registro de cuota | `sourceKey` único; agregar `balance`, `paidAmount`, `documentType`, `documentSerie`, `documentNumber`, `documentDate`, `dueDate`, `sourceStatus` |
| `QuotaTariff` | Tarifa por año/tipo/moneda | `@@unique([year, membershipType, currency])`; vigencias si el negocio lo exige |
| `QuotaGenerationRequest` | Idempotencia de generación | `@@unique([idempotencyKey])`; actor, payload hash, resultado, timestamps |
| `QuotaGenerationRun` | Corrida individual/masiva/automática | estado, alcance, contadores, checkpoint, errores |
| `QuotaGenerationItem` | Detalle por socio | `@@unique([runId, personId])`; estado, motivo, cuota creada |
| `QuotaEligibilitySnapshot` (opcional) | Evidencia de elegibilidad al generar | estado, pendientes, período, tarifa, timestamp |
| `QuotaOutbox` | Escritura confiable SIE↔Afiliaciones | estado, intentos, próximo intento, payload |
| `QuotaReconciliation` | Resultado de conciliación | fecha, diferencias por año/moneda/estado |

No crear tablas hasta autorización; esto es diseño.

### 13.3 Servicios de dominio

- `QuotaEligibilityService`: estados A/E, >3 pendientes, anticipadas, sin historial; devuelve decisión + motivo.
- `QuotaPeriodService`: encadenamiento, año, cruce de año, prorrateo de servicio.
- `QuotaTariffResolver`: tarifa por año/tipo/moneda; fallback explícito; sin inventar.
- `QuotaNumberService`: secuencia por socio o `sourceKey` único; nunca `MAX+1` sin garantía.
- `QuotaIndividualGenerationService`, `QuotaMassGenerationService`, `QuotaAutomaticGenerationService`.
- `QuotaIdempotencyService`: clave única, replay, conflicto por payload distinto.
- `QuotaAuditService`: auditoría correlacionada con `runId`/`requestId`.
- `QuotaReconciliationService`: comparación de conteos, importes, saldos y estados contra SIE.

### 13.4 Concurrencia, transacciones e idempotencia

- Transacción por socio/cuota; una corrida no debe ser atómica global.
- `SELECT ... FOR UPDATE` (o advisory lock por persona) + restricción única.
- Clave de idempotencia única en tabla; si el payload difiere, 409.
- Outbox para reintentos y para evitar pérdida entre sistemas.
- Reintentos con backoff y circuito; nunca reintentar una operación incierta sin conciliar.

### 13.5 Compatibilidad histórica

- Migrar `ABTSO10` y mantener el histórico de importes; no reescribir cuotas.
- Conservar `SocCod`, `SocPagIte`, `SocParRIte`, `SocPagTip` como claves de correlación.
- Importar saldo/abonado/documento desde SIE para permitir conciliación.
- Documentar tipos `5` y `R` antes de migrarlos.
- Tratar los 4.282 saldos inconsistentes y los 2 socios con más de una cuota `C` en el mismo año (no implica duplicado) como casos de negocio, no “corregir” automáticamente.

### 13.6 Transición y rollback

- **Fase 0:** congelar GeneXus y confirmar SIE como único generador; respaldo; línea base de conteos/importes.
- **Modo espejo:** Afiliaciones solo lee y crea vía SIE (estado actual).
- **Modo sombra:** Afiliaciones calcula la cuota que generaría, sin escribir; se compara con SIE.
- **Cutover:** apagar generación en SIE, encender Afiliaciones, mantener flag; conciliar antes/después.
- **Rollback:** volver a SIE (flag off), restaurar respaldo, reconciliar; nunca “reparar” en caliente sin evidencia.

---

## 14. Plan de migración por fases

> No se inicia ninguna fase. Cada fase requiere autorización explícita.

### Fase 0 — Gobierno y línea base
- **Objetivo:** un solo escritor, respaldo y métricas base.
- **Alcance:** congelar GeneXus; confirmar SIE; respaldos; conteos/importes por año/moneda/estado.
- **Dependencias:** decisión administrativa (fuente de verdad).
- **Archivos:** documentación; scripts de solo lectura.
- **Datos:** ninguno (solo lectura).
- **Riesgos:** seguir generando en dos sistemas.
- **Aceptación:** acta de fuente de verdad; baseline reproducible.
- **Pruebas:** consultas de conteo y suma.
- **Avance:** baseline aprobado.

### Fase 1 — Tarifas
- **Objetivo:** Afiliaciones dueña de la tarifa o espejo confiable.
- **Alcance:** `ABTSO10` → `QuotaTariff`; CRUD; auditoría; reglas de vigencia.
- **Dependencias:** Fase 0; decisión de propiedad.
- **Archivos:** `modules/afiliaciones/quotas`, Prisma, APIs.
- **Datos:** migración de 29 filas + histórico.
- **Riesgos:** importes mal migrados.
- **Aceptación:** paridad 1:1 con `ABTSO10` y pruebas de borde.
- **Pruebas:** tarifa inexistente, vencida, múltiple, moneda.
- **Avance:** paridad de tarifas.

### Fase 2 — Endurecer espejo y conciliación
- **Objetivo:** espejo con saldo/abonado/documento y reconciliación.
- **Alcance:** extender contrato SIE (`estado`), `AssociateQuota`, conciliación.
- **Dependencias:** Fase 1; cambios en SIE (autorización).
- **Archivos:** `QuotaNormalizer`, `QuotaIngestionService`, `AssociateQuota`, APIs.
- **Datos:** backfill desde SIE.
- **Riesgos:** divergencia y pérdida.
- **Aceptación:** 0 diferencias no explicadas; reporte de conciliación.
- **Pruebas:** conciliación de saldos, faltantes, duplicados.
- **Avance:** conciliación estable.

### Fase 3 — Elegibilidad, períodos y numeración
- **Objetivo:** motor local equivalente.
- **Alcance:** reglas A/E, >3, anticipadas, períodos, prorrateo de servicio, numeración.
- **Dependencias:** Fases 1–2.
- **Archivos:** nuevos servicios de dominio, pruebas.
- **Datos:** ninguno.
- **Riesgos:** divergencia de reglas.
- **Aceptación:** mismas decisiones que SIE en una matriz de casos.
- **Pruebas:** matriz de §15 (sin escritura).
- **Avance:** paridad de decisión.

### Fase 4 — Generación individual nativa (sombra y flag)
- **Objetivo:** crear cuota en Afiliaciones con idempotencia y auditoría.
- **Alcance:** `QuotaGenerationRequest`, outbox, flag, comparación con SIE.
- **Dependencias:** Fase 3; autorización de escritura.
- **Archivos:** `QuotaCreationService` (evolucionar), nuevas tablas.
- **Datos:** nuevas tablas; no reescribir históricos.
- **Riesgos:** duplicado/divergencia.
- **Aceptación:** sombra 100 % igual; idempotencia probada; rollback probado.
- **Pruebas:** §15 individuales.
- **Avance:** cutover individual aprobado.

### Fase 5 — Generación masiva
- **Objetivo:** lotes con vista previa, límites y reanudación.
- **Alcance:** selección, filtros, lotes, errores por ítem, reporte.
- **Dependencias:** Fase 4.
- **Archivos:** nuevos servicios/endpoints.
- **Datos:** registros de corrida.
- **Riesgos:** duplicados y saturación.
- **Aceptación:** lote de prueba revertido; conciliación.
- **Pruebas:** §15 masivas.
- **Avance:** lote controlado.

### Fase 6 — Generación automática
- **Objetivo:** reemplazar el proceso diario de SIE.
- **Alcance:** scheduler, interruptor, lock, tope, reintentos, morosos.
- **Dependencias:** Fases 4–5; apagado de SIE/GeneXus.
- **Archivos:** scheduler, servicios, tablas de corrida.
- **Datos:** registros de corrida y outbox.
- **Riesgos:** duplicación si coexisten.
- **Aceptación:** una corrida diaria equivalente; 0 duplicados.
- **Pruebas:** §15 automáticas.
- **Avance:** cutover automático.

### Fase 7 — Ciclo de vida, facturación y pagos
- **Objetivo:** decidir si Afiliaciones asume facturación/pagos o se mantienen en SIE.
- **Alcance:** estados, vouchers, documentos, saldos, anulaciones.
- **Dependencias:** Fases 2, 4–6; decisión de negocio.
- **Archivos:** `payments`, `quotas`, integraciones.
- **Datos:** histórico financiero.
- **Riesgos:** inconsistencia contable.
- **Aceptación:** conciliación y auditoría.
- **Pruebas:** pagos, anulaciones, parciales.
- **Avance:** decisión de alcance.

### Fase 8 — Migración histórica y cierre
- **Objetivo:** consolidar historia y retirar la generación legacy.
- **Alcance:** backfill, reconciliación final, rollback, documentación.
- **Dependencias:** todas.
- **Datos:** cuotas históricas, saldos, documentos.
- **Riesgos:** pérdida/duplicación.
- **Aceptación:** conciliación 100 % explicada; rollback probado.
- **Pruebas:** reconciliación integral.
- **Avance:** cierre autorizado.

**¿Tarifas antes que generación?** Sí. **Dependencias con Facturación Individual y Grupal:** ambas consumen `ATESR10` y `AMSOC30`; si Afiliaciones genera cuotas pero no factura, debe seguir exponiendo los servicios a SIE o asumir también la facturación. No se debe independizar la generación sin resolver esa dependencia.

---

## 15. Matriz de pruebas futura

> Diseño; no ejecutar pruebas que escriban datos. Las pruebas de escritura deben correr en base efímera/revertida y con autorización.

| # | Caso | Tipo | Esperado | ¿Escribe? |
|---|---|---|---|---|
| 1 | Generación individual válida (A con tarifa) | Integración | Cuota + servicio + enlace + auditoría | Sí |
| 2 | Asociado no elegible (X/R/F/U/V/H) | Unidad | 409, sin escritura | No |
| 3 | Asociado sin historial de cuota `C` | Unidad | 409 “no tiene cuota anterior” | No |
| 4 | Cuota del período ya existente | Integración | No duplica; replay o 409 | Sí (revertida) |
| 5 | Cuota de período futuro | Integración | Permitida/denegada según política | Sí |
| 6 | Tarifa inexistente | Unidad | 409 con motivo; sin cuota | No |
| 7 | Tarifa vencida/no vigente | Unidad | 409; sin cuota | No |
| 8 | Múltiples monedas (S/ y US$) | Integración | Conserva moneda o normaliza según regla | Sí |
| 9 | Prorrateo de servicio al cruzar 31-dic | Integración | 2 líneas que suman el importe | Sí |
| 10 | 0/1/2/3/4+ cuotas pendientes | Unidad | Matriz de §4.3 | No |
| 11 | Solicitudes simultáneas mismo socio | Integración | 1 cuota; la otra espera/409 | Sí |
| 12 | Reintento con la misma clave | Integración | Devuelve la misma cuota (`idempotente=true`) | Sí |
| 13 | Reintento con clave diferente, misma intención/período | Integración | **No** crea otra obligación para el mismo período; devuelve la existente o 409; solo avanza si la intención es el período siguiente | Sí |
| 14 | Error de sincronización posterior | Integración | Cuota en SIE; local `PENDING`; alerta | Sí |
| 15 | Fallo parcial de transacción | Integración | Rollback del socio; resto continúa | Sí |
| 16 | Generación masiva | Integración | Lote, límites, reporte, sin duplicados | Sí |
| 17 | Recuperación de proceso interrumpido | Integración | Reanuda desde checkpoint; sin duplicar | Sí |
| 18 | Conciliación de saldos SIE↔Afiliaciones | Lectura | 0 diferencias no explicadas | No |
| 19 | Doble clic en endpoint legacy | Integración | Detectar duplicado (hoy no lo evita) | Sí |
| 20 | Moneda inválida (`2`, vacío) | Unidad | Rechazo/mapeo explícito | No |
| 21 | Tipo `5` / `R` | Unidad | Rechazo o regla documentada | No |
| 22 | Cuota sin servicio (56,0 %) | Lectura | Se detecta y se puede generar servicio | No |
| 23 | `SocFFMem` no cambia al generar | Integración | Sin cambio | Sí |
| 24 | Permisos y flag apagado | Unidad | 403/503 sin escritura | No |

---

## 16. Decisiones pendientes del área administrativa

1. **Fuente de verdad final:** ¿SIE sigue generando o Afiliaciones asume? Fecha de cutover.
2. **Propiedad de Tarifas:** ¿Afiliaciones administra `ABTSO10` o solo lo replica?
3. **Regla de importe:** ¿se mantiene “copiar la última cuota” o se unifica con “tarifa del año”? ¿Qué pasa si la tarifa cambia?
4. **Moneda del proceso automático:** ¿debe respetar la moneda de la última cuota o seguir en `S/.`?
5. **Cuotas anticipadas:** ¿hasta cuántos años? ¿límite de 3 pendientes? ¿aprobación?
6. **Regla >3:** ¿se mantiene el paso automático a Separado? ¿excepciones?
7. **Adherentes (`T`):** ¿tienen cuota de persona o solo `AMSAD30`? ¿Vitalicios/Honorarios generan cuota?
8. **Concepto y vencimiento:** ¿se incorpora fecha de vencimiento a la cuota? ¿concepto extraordinario?
9. **Numeración:** ¿se conserva `SocPagIte` como número visible o se adopta un número funcional?
10. **Facturación:** ¿Afiliaciones asume facturación individual/grupal o queda en SIE?
11. **Pagos y saldos:** ¿quién actualiza `SocPagSdo/SocPagACt` en el futuro?
12. **Datos históricos:** ¿cómo se tratan los 4.282 saldos inconsistentes, los 2 socios con más de una cuota `C` por año (no implica duplicado) y los 18 solapamientos?
13. **Idempotencia:** ¿se exige clave en toda creación (incluida la pantalla SOC)?
14. **Permisos:** ¿se separan creación, separación, tarifas e interruptor?
15. **Reconciliación:** tolerancia aceptada y responsable de resolver diferencias.
16. **Rollback:** ventana, responsable y criterio de aborto.

---

## 17. Evidencias por archivo, método y consulta

### 17.1 SIE — código

- `resource/CuotasSocioResource.java:33-46,309-317,357-443` — endpoints y sistema `SOC`.
- `resource/IntegracionCuotasSocioResource.java:29-67` — contrato idempotente.
- `service/AsociadoCuotaService.java:34-220` — lista/detalle/estados calculados/asignación; `crearCuota` delega.
- `service/ProcesoCuotasService.java:41-557` — proceso, vista previa, cuota individual, idempotencia, tarifa.
- `service/GeneracionCuotasService.java:31-252` — servicios faltantes, separados.
- `service/AsociadoService.java:423-508` — `crearServiciosCuota`, prorrateo, `SerCod`.
- `service/TarifaSocioService.java:28-225` — CRUD y reglas de tarifa.
- `repo/ProcesoCuotasRepository.java:41-230` — consultas, locks, interruptor, última corrida.
- `repo/GeneracionCuotasRepository.java:20-260` — `MAX_CUOTAS_SIN_PAGAR=3`, candidatas, separación.
- `repo/CuotaSocioRepository.java:24-366` — consulta/facturación, tipos.
- `repo/SocioRepository.java:281-400` — numeración e inserción `AMSOC30`.
- `repo/ServicioSocioRepository.java:32-159` — tarifa `ABTSO10`, `ATESR10`.
- `repo/TarifaSocioRepository.java:18-139` — CRUD `ABTSO10`.
- `repo/LogSeguridadRepository.java:14-88` — auditoría `ATLOG10` y recorte a 500.
- `tarea/TareaCuotasSocios.java:27-89` — scheduler.
- `config/StartupListener.java:31-53` — registro de tareas.
- `security/Secured.java:15-50` — permisos.

### 17.2 SIE — documentación

- `docs/CUOTAS-ASOCIADOS-PRD.md` §12–§15, §23–§23.2 — reglas, proceso, anticipadas, tarifas.
- `docs/ASOCIADOS-CONTRATO.md` — contrato de alta/renovación, tablas, prorrateo, series.
- `docs/ADHERENTES-DISENO.md` — adherentes como empresa.
- `docs/PASE-PRODUCCION-BD.md` — scripts y pases.

### 17.3 SIE — consultas de solo lectura ejecutadas

```sql
-- Volúmenes y estados
SELECT SocStatus, COUNT(*) FROM dbo.AMSOC10 GROUP BY SocStatus;
SELECT SocPagTip, COUNT(*), COUNT(DISTINCT SocCod), SUM(CAST(SocPagICu AS decimal(18,2))) FROM dbo.AMSOC30 GROUP BY SocPagTip;
SELECT MonCod, COUNT(*) FROM dbo.AMSOC30 GROUP BY MonCod;

-- Saldos y calidad
SELECT SUM(CASE WHEN SocPagSdo>0 AND RTRIM(ISNULL(SocPagDPv,''))='' THEN 1 ELSE 0 END) pendientes,
       SUM(CASE WHEN ABS(SocPagSdo-(SocPagICu-SocPagACt))>0.009 THEN 1 ELSE 0 END) inconsistentes
FROM dbo.AMSOC30 WHERE SocPagTip='C';
SELECT SocCod,SocPagAni,COUNT(*) FROM dbo.AMSOC30 WHERE SocPagTip='C' GROUP BY SocCod,SocPagAni HAVING COUNT(*)>1;

-- Catálogo
SELECT name FROM sys.triggers tr JOIN sys.tables t ON t.object_id=tr.parent_id
 WHERE t.name IN ('AMSOC10','AMSOC30','ABTSO10','ATESR10','ATLOG10');
SELECT tc.TABLE_NAME, tc.CONSTRAINT_TYPE, tc.CONSTRAINT_NAME
 FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
 WHERE tc.TABLE_NAME IN ('AMSOC10','AMSOC30','ABTSO10','ATESR10','ATLOG10');
SELECT TarAnno,TarMontAct,TarMontCol,TarMontEst FROM dbo.ABTSO10 ORDER BY TarAnno;
```

**Resultados clave:** 87.981 filas `AMSOC30`; 12.535 socios; 20.920 pendientes; 34.464 facturadas; 4.282 saldos inconsistentes; 2 socios con >1 `C` por año; 18 solapados; 141 sin tarifa; 2.293 A y 5.457 E con importe fuera de tarifa; 36.291 con servicio vs 46.157 sin servicio; 2.484 separables; **0 triggers**, **0 FKs** en las tablas de cuota.

### 17.4 Afiliaciones — código

- `modules/afiliaciones/quotas/Services/QuotaCreationService.ts:30-219` — validación, identidad, creación, sync, auditoría.
- `modules/afiliaciones/quotas/Services/QuotaSieClient.ts:46-167` — solo lectura, reintentos y circuito.
- `modules/afiliaciones/quotas/Services/QuotaNormalizer.ts:7-183` — normalización, monedas, identidad.
- `modules/afiliaciones/quotas/Services/QuotaSyncService.ts` — corridas y reanudación.
- `modules/afiliaciones/quotas/Config/QuotaCreationConfig.ts:8-28` — flag.
- `app/api/afiliaciones/quotas/associates/[personId]/new-quota/route.ts:25-97` — permisos, rate limit, errores.
- `prisma/schema.prisma:1826-1919` — modelos.
- `prisma/migrations/20261118120000_add_associate_quotas/migration.sql` — tablas/índices/FKs.
- `prisma/seed/auth/data/permissions.data.ts:110-115` — `create:quotas`.
- `modules/afiliaciones/quotas/Components/QuotaCreationModal.tsx:15-213` — UI y manejo de incertidumbre.
- `modules/afiliaciones/quotas/Components/QuotasAssociateDrawer.tsx:203-209` — botón.

### 17.5 Afiliaciones — consultas de solo lectura ejecutadas

```sql
SELECT count(*) FROM associate_quotas;                       -- 89.995
SELECT count(*) FROM quota_sync_runs;                        -- 11
SELECT status, count(*) FROM quota_sync_runs GROUP BY status;-- 10 SUCCEEDED, 1 PARTIAL
SELECT concept, accounting_status, currency, count(*) FROM associate_quotas GROUP BY 1,2,3;
SELECT count(*) FILTER (WHERE person_id IS NULL) FROM associate_quotas; -- 0
SELECT status, count(*) FROM quota_sync_items GROUP BY status;
```

### 17.6 Pruebas ejecutadas

```text
npx vitest run modules/afiliaciones/quotas/Tests/QuotaCreationService.test.ts \
  "app/api/afiliaciones/quotas/associates/[personId]/new-quota/route.test.ts"
→ Test Files 2 passed, Tests 15 passed
```

---

## 18. Dictamen final

**AUDIT-COMPLETE** (alcance local, solo lectura).

La auditoría cubrió el código del SIE 2.0, su catálogo de base (PKs, índices, FKs, triggers, procedimientos), el perfilamiento histórico local, el módulo de Cuotas de Afiliaciones, su modelo Prisma, sus endpoints, permisos, flag y pruebas mockeadas. Se identificaron las reglas reales, las divergencias entre caminos de generación y las brechas de paridad.

**No es seguro avanzar a la implementación nativa todavía.** Prerrequisitos obligatorios:

1. **Congelar GeneXus** y confirmar por escrito que SIE es el único generador hasta el cutover.
2. **Designar la fuente de verdad** y la fecha/condiciones de transición, con rollback probado.
3. **Resolver la regla de importe/moneda** (última cuota vs tarifa del año; proceso en `S/.`).
4. **Endurecer idempotencia y unicidad** (tabla de claves, unique de cuota, secuencia).
5. **Extender el contrato/espejo** con saldo, abonado y documento para conciliación financiera.
6. **Tarifas primero** (o en la misma fase) con paridad 1:1 y pruebas de borde.
7. **Sanear o aceptar formalmente** los datos históricos: 4.282 saldos inconsistentes, 2 socios con más de una cuota `C` en el mismo año (no implica duplicado), 18 solapamientos, 141 sin tarifa, 37 años desalineados, 5 monedas inválidas.
8. **Definir el alcance de Facturación/Pagos** (individual y grupal) y su dependencia con `ATESR10`.
9. **Cerrar las decisiones administrativas** de la sección 16.
10. **Documentar `CUOTAS-01`** o el contrato de aceptación equivalente; hoy no existe trazabilidad formal.

Con esos prerrequisitos cerrados, la arquitectura propuesta de la sección 13 permite migrar por fases sin microservicios, reutilizando el módulo `quotas`, Prisma y los patrones existentes de Afiliaciones.

**Fin de la auditoría. No se implementa nada en esta fase; se espera autorización.**
