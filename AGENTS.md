# Plataforma de Afiliaciones IIMP — guía de trabajo

## Política operativa de desarrollo y despliegues

> **Antes de modificar, integrar o desplegar Afiliaciones IIMP, leer `docs/release-engineering/DEV-WORKFLOW-OPT-01.md` y aplicar su checklist. Si entra en conflicto con protecciones, reglas de seguridad o autorizaciones, respetar el control más estricto.**

## Contexto y fuentes de verdad

Esta aplicación administra postulaciones, evaluaciones, avales, expedientes, asociados, seguridad y consulta pública del IIMP. El código y `prisma/schema.prisma` son la fuente de verdad cuando difieran de la documentación. No inventar reglas, campos, endpoints, credenciales ni contratos de proveedores.

Consultar antes de cambios en dominios críticos:

- [Arquitectura](docs/ARCHITECTURE.md)
- [Reglas de negocio](docs/BUSINESS_RULES.md)
- [Pagos](docs/PAYMENTS.md)
- [Base de datos](docs/DATABASE.md)

## Stack y arquitectura

- Next.js 16 con App Router, React 19 y TypeScript estricto.
- Prisma ORM con PostgreSQL; Tailwind CSS, React Hook Form, Zod y Auth.js.
- Código organizado principalmente por dominio en `modules/`.
- Flujo predominante: View/Component → API client/Hook → Route Handler o Server Action → Service → Repository → Prisma.
- Existen excepciones heredadas que usan Prisma directamente en rutas o servicios. No ampliarlas sin una razón explícita.

Antes de modificar código Next.js, leer la guía aplicable de la versión instalada en `node_modules/next/dist/docs/`.

## Convenciones por capa

- **Views y Components:** UI e interacción; no acceder a Prisma ni contener reglas críticas. Reutilizar componentes y clientes API existentes.
- **Route Handlers y Server Actions:** validar entrada, autenticar/autorizar cuando corresponda, delegar el caso de uso y devolver contratos claros.
- **Services:** concentran casos de uso y reglas de negocio. Usar transacciones para cambios atómicos; no incluir secretos ni detalles de UI.
- **Repositories:** encapsulan persistencia Prisma y devuelven estructuras de dominio, no modelos de presentación.
- **Validaciones:** mantener validación cliente y servidor; el servidor es la fuente de verdad. Reutilizar Zod o validadores existentes según el patrón del módulo.

`modules/afiliaciones/postulacion` es la referencia principal para nuevos casos de uso de afiliaciones: contiene DTOs, entidades, validadores, servicios y repositorios.

## Prisma, seguridad y acceso

- No modificar `prisma/schema.prisma`, ejecutar migraciones ni generar cambios destructivos sin autorización explícita.
- Antes de cambiar datos, revisar relaciones, enums, seeds y consumidores.
- Usar `contextService.requireAuth`, `requireRole` o `requirePermission` según el caso; no asumir que la UI protege una ruta.
- Secretos solo en servidor: nunca en componentes, logs, commits ni `NEXT_PUBLIC_*`. No almacenar PAN/CVV ni datos sensibles innecesarios.
- No confiar en IDs, estados, montos o permisos enviados por el navegador.

## Reglas de trabajo

- Analizar primero el flujo real, contratos y consumidores; distinguir lo implementado de lo propuesto o pendiente.
- Hacer el cambio mínimo dentro del alcance pedido; no reescribir módulos no relacionados.
- Preservar cambios locales ajenos. Revisar el estado del worktree si el entorno lo permite.
- No instalar dependencias, hacer commits, push ni cambiar configuración Git salvo pedido explícito.
- Documentar discrepancias relevantes entre código y documentación en vez de resolverlas silenciosamente.

## Reglas operativas permanentes

Aplicar las reglas globales de OpenCode y, en este repositorio, las siguientes precisiones:

- **Mínima intervención:** resolver solo lo solicitado; no convertir un ajuste pequeño en auditoría, rediseño o nueva fase.
- **Contexto:** leer solo archivos relevantes, usar búsquedas focalizadas y reutilizar evidencias de la sesión; no repetir diagnósticos.
- **Tiempo:** agrupar lecturas independientes, evitar esperas arbitrarias y no consultar procesos externos indefinidamente; comunicar bloqueos concretos.
- **Git y ramas:** preferir ramas/PR existentes, consolidar cambios relacionados y no crear una rama o worktree por cada defecto. Ramas permanentes: `qa` (por defecto) y `master`. Las ramas temporales se eliminan tras integrarse, desplegarse y verificarse; no acumular ramas obsoletas. Antes de borrar, confirmar que el contenido ya está en `qa`/`master` (merge/PR o `git cherry`); el trabajo único no integrado se preserva o archiva, y se eliminan los worktrees temporales huérfanos.
- **CI/CD y Docker:** no modificar workflows sin un defecto demostrado; no reconstruir imágenes válidas; reutilizar SHA/digest; validar preflight antes de desplegar y no saltarse controles.
- **Tags inmutables:** nunca eliminar ni reutilizar un tag inmutable para asignarle otro digest. Cada corrección debe generar un tag nuevo y único, vinculado al commit y al digest correspondiente.
- **AWS:** diagnóstico preferentemente de solo lectura; no modificar IAM, Terraform, RDS, SSM o infraestructura sin autorización; verificar cuenta, región y ambiente; no imprimir secretos.
- **Pruebas:** priorizar pruebas focalizadas o una prueba manual autorizada. No investigar autenticación interna, generar sesiones artificiales, suplantar usuarios ni modificar cuentas reales. No emitir pagos, correos, carnets o pases sin autorización específica.
- **Bloqueos:** identificar causa, proponer el mínimo cambio, resolver si está autorizado y solicitar únicamente la decisión faltante. No iniciar automáticamente nuevas cadenas de ramas, PR, auditorías o pipelines.
- **Entrega:** reportar resultado, cambios, validaciones, bloqueantes y siguiente acción; evitar repetir contexto histórico.
- **Finalización:** detener la ejecución al cumplir el objetivo; no buscar mejoras ni crear tareas no solicitadas.

## Pagos

El dominio futuro es `modules/afiliaciones/payments`. No implementar Niubiz, payloads, endpoints, firmas ni credenciales sin documentación oficial y requerimientos aprobados. El diseño nuevo debe seguir UI → PaymentApi → Route Handler/Server Action → PaymentService → PaymentRepository → Prisma, aislando proveedores detrás de un contrato. Consultar `docs/PAYMENTS.md` antes de tocar este dominio.


<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
