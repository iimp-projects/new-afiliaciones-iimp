# Protección del repositorio — propuesta FASE 02 (no aplicada)

Estado actual (CONFIRMADO 2026-10-24): `master` sin protección, repo PUBLIC, secret scanning deshabilitado, sin rulesets, 3 admins con push directo.

## Comandos preparados (requieren aprobación del owner — NO ejecutados)

```bash
REPO=iimp-projects/new-afiliaciones-iimp

# 1. Activar secret scanning + push protection (requiere owner; repo debe ser
#    público o tener GitHub Advanced Security para code scanning).
gh api -X PATCH repos/$REPO \
  -f security_and_analysis.secret_scanning=enable \
  -f security_and_analysis.secret_scanning_push_protection=enable

# 2. Ruleset para master: PR obligatorio, 1 aprobación, status checks, sin force-push.
gh api repos/$REPO/rulesets -f name='protect-master' \
  -f enforcement=enabled \
  -f target=branch \
  -f conditions='{"ref_name":{"include":["refs/heads/master"],"exclude":[]}}' \
  -F rules='[
    {"type":"pull_request","parameters":{"required_approving_review_count":1,
      "dismiss_stale_reviews_on_push":true,"require_code_owner_review":false,
      "required_review_thread_resolution":true}},
    {"type":"required_status_checks","parameters":{"strict_required_status_checks_policy":true,
      "required_status_checks":[{"context":"verify"},{"context":"docker-artifact"}]}},
    {"type":"deletion"},
    {"type":"non_fast_forward"}
  ]'

# 3. Endurecer entorno prod (can_admins_bypass=false, self-review prohibido).
gh api -X PUT repos/$REPO/environments/prod \
  -f wait_timer=0 \
  -f prevent_self_review=true \
  -f can_admins_bypass=false

# 4. deployment_branch_policy para qa y prod (restringir a master).
#    (requiere API de deployment branch policy: POST
#     /repos/{owner}/{repo}/environments/{env}/deployment-branch-policies)
```

## Notas

- `prevent_self_review` solo se aplica a reglas `required_reviewers`; hoy el único revisor de `prod` es `maxichajaya2`, que también es quien publica → no es separación de funciones real.
- No se modifica visibilidad ni permisos sin aprobación explícita del owner (constraint de la tarea).
- El cambio de visibilidad a `private` es una decisión del owner y está fuera del alcance de esta ejecución.
