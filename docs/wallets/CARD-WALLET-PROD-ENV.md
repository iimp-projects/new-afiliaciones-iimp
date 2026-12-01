# Wallet PROD - Contrato de variables

Este documento solo contiene **nombres y placeholders**. Los valores reales deben
cargarse en AWS Systems Manager Parameter Store como `SecureString` o `String`
según corresponda. Nunca versionar certificados, llaves, JSON de servicio ni
passphrases.

## Variables no secretas

| Variable | Uso | Valor inicial recomendado |
| --- | --- | --- |
| `CARD_GOOGLE_WALLET_ENABLED` | Habilita Google Wallet | `false` hasta autorización |
| `CARD_APPLE_WALLET_ENABLED` | Habilita Apple Wallet | `false` hasta autorización |
| `CARD_GOOGLE_WALLET_MODE` | Modo Google | `REAL` |
| `CARD_APPLE_WALLET_MODE` | Modo Apple | `REAL` |
| `CARD_WALLET_LOCAL_SIMULATION` | Simulación local | `false` en PROD |
| `CARD_WALLET_SYNC_ENABLED` | Worker de sincronización | `false` hasta habilitar worker |
| `CARD_WALLET_SYNC_BATCH_SIZE` | Lote de sync | `25` |
| `CARD_WALLET_SYNC_MAX_ATTEMPTS` | Reintentos de sync | `8` |
| `CARD_WALLET_SYNC_LEASE_SECONDS` | Lease de sync | `120` |
| `CARD_WALLET_SYNC_INTERVAL_SECONDS` | Intervalo de sync | `60` |
| `GOOGLE_WALLET_ISSUER_ID` | Issuer de producción | placeholder |
| `GOOGLE_WALLET_CLASS_ID` | Clase de producción | placeholder |
| `GOOGLE_WALLET_OBJECT_PREFIX` | Namespace de objetos | placeholder |
| `GOOGLE_WALLET_CLASS_AUTO_CREATE` | Crear clase automáticamente | `false` |
| `APPLE_WALLET_TEAM_ID` | Team ID de Apple | placeholder |
| `APPLE_WALLET_PASS_TYPE_ID` | Pass Type ID | placeholder |
| `APPLE_WALLET_ORGANIZATION_NAME` | Nombre institucional | `Instituto de Ingenieros de Minas del Peru` |
| `APPLE_WALLET_UPDATES_ENABLED` | PassKit + APNs | `true` cuando esté aprobado |
| `APPLE_WALLET_WEB_SERVICE_URL` | Endpoint PassKit HTTPS | `https://<PROD_HOST>/api/afiliaciones/carnet/wallet/apple` |
| `APPLE_WALLET_APNS_KEY_ID` | Key ID APNs | placeholder |
| `APPLE_WALLET_APNS_TEAM_ID` | Team ID APNs | placeholder |
| `CARD_WALLET_PASS_AUTH_SECRET_VERSION` | Versión del secreto HMAC | `1` |

## Secretos en SSM SecureString

El bootstrap de PROD convierte el nombre del parámetro de `kebab-case` a
`UPPER_SNAKE_CASE`. Usar estos nombres:

| Parámetro SSM | Variable resultante |
| --- | --- |
| `google-wallet-service-account-json-b64` | `GOOGLE_WALLET_SERVICE_ACCOUNT_JSON_B64` |
| `apple-wallet-pass-cert-b64` | `APPLE_WALLET_PASS_CERT_B64` |
| `apple-wallet-pass-key-b64` | `APPLE_WALLET_PASS_KEY_B64` |
| `apple-wallet-pass-key-passphrase` | `APPLE_WALLET_PASS_KEY_PASSPHRASE` |
| `apple-wallet-wwdr-cert-b64` | `APPLE_WALLET_WWDR_CERT_B64` |
| `apple-wallet-apns-key-b64` | `APPLE_WALLET_APNS_KEY_B64` |
| `card-wallet-pass-auth-secret` | `CARD_WALLET_PASS_AUTH_SECRET` |
| `card-wallet-pass-auth-secret-previous` | `CARD_WALLET_PASS_AUTH_SECRET_PREVIOUS` |

No mezclar `_B64`, `_PEM` y `_FILE` para una misma credencial. El runtime rechaza
contenidos distintos.

## Orden de activación

1. Crear los parámetros `String` y `SecureString` de PROD.
2. Aplicar Terraform para que el rol de la instancia pueda leer los ARNs.
3. Desplegar la imagen que contiene el código Wallet.
4. Verificar que la app arranca con ambos flags en `false`.
5. Activar `CARD_GOOGLE_WALLET_ENABLED=true` o `CARD_APPLE_WALLET_ENABLED=true`
   según aprobación.
6. Probar emisión, actualización, revocación y QR en un asociado sintético.
7. Solo después habilitar el worker de sincronización.

## Rollback

- Poner el flag del proveedor en `false` y reiniciar la app.
- No borrar clases, objetos, certificados ni parámetros.
- Restaurar la versión anterior de los parámetros SSM si hubo cambio de credencial.
