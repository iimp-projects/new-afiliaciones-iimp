#requires -Version 5.1
<#
.SYNOPSIS
  Actualiza la IP autorizada (dinamica) para acceder al proxy pgAdmin (TCP 5432).

.DESCRIPTION
  Obtiene la IP publica IPv4 actual y actualiza EXCLUSIVAMENTE las reglas de
  ingreso TCP 5432 del Security Group del proxy que llevan la descripcion
  "pgadmin-dynamic-ip". No toca reglas de otros administradores ni abre
  rangos amplios (nunca 0.0.0.0/0).

  Idempotente: si la IP actual ya esta autorizada, no cambia nada; si cambio,
  agrega la nueva /32 y retira las antiguas gestionadas por este mecanismo.

  Requisitos:
    - AWS CLI v2 instalada y en PATH.
    - Perfil AWS configurado con permisos minimos:
        aws configure --profile pgadmin-ip
      (AuthorizeSecurityGroupIngress / RevokeSecurityGroupIngress solo sobre
       el SG del proxy).
#>

[CmdletBinding()]
param(
    [string]$Profile         = "pgadmin-ip",
    [string]$Region          = "us-east-2",
    [string]$SecurityGroupId = "sg-03e4cdc1db950fe7d",
    [int]   $Port            = 5432,
    [string]$RuleDescription = "pgadmin-dynamic-ip",
    [string]$IpProvider      = "https://checkip.amazonaws.com"
)

$ErrorActionPreference = "Stop"

function Test-AwsCli {
    if (-not (Get-Command aws -ErrorAction SilentlyContinue)) {
        throw "AWS CLI no encontrado. Instala AWS CLI v2 e intenta de nuevo."
    }
}

function Get-CurrentPublicIp {
    try {
        $ip = (Invoke-WebRequest -Uri $IpProvider -UseBasicParsing -TimeoutSec 20).Content.Trim()
    }
    catch {
        throw "No se pudo obtener la IP publica actual: $_"
    }
    if ($ip -notmatch '^(\d{1,3}\.){3}\d{1,3}$') {
        throw "IP publica invalida obtenida: '$ip'"
    }
    return $ip
}

function Get-ManagedRules {
    $json = & aws ec2 describe-security-group-rules `
        --filters "Name=group-id,Values=$SecurityGroupId" `
        --profile $Profile --region $Region --output json 2>$null
    if ($LASTEXITCODE -ne 0) {
        throw "No se pudo leer el Security Group $SecurityGroupId (verifica el perfil '$Profile')."
    }
    $rules = ($json | ConvertFrom-Json).SecurityGroupRules | Where-Object {
        $_.IsEgress -eq $false -and
        $_.FromPort -eq $Port -and
        $_.ToPort -eq $Port -and
        $_.Description -eq $RuleDescription
    }
    return @($rules)
}

Test-AwsCli
$currentIp   = Get-CurrentPublicIp
$currentCidr = "$currentIp/32"
Write-Host ("IP publica actual: {0}" -f $currentCidr)

$rules = Get-ManagedRules

$alreadyPresent = $rules | Where-Object { $_.CidrIpv4 -eq $currentCidr }

if ($alreadyPresent) {
    Write-Host ("IP ya autorizada: {0} (sin cambios)" -f $currentCidr)
}
else {
    $ipPerms = ('[{{"IpProtocol":"tcp","FromPort":{0},"ToPort":{0},"IpRanges":[{{"CidrIp":"{1}","Description":"{2}"}}]}}]' -f $Port, $currentCidr, $RuleDescription)
    $tmpFile = Join-Path $env:TEMP ("pgadmin-ip-" + [guid]::NewGuid().ToString("N") + ".json")
    [System.IO.File]::WriteAllText($tmpFile, $ipPerms)
    $uri = "file://" + $tmpFile.Replace('\', '/')
    & aws ec2 authorize-security-group-ingress --group-id $SecurityGroupId --ip-permissions $uri --profile $Profile --region $Region --output json 2>$null | Out-Null
    Remove-Item -LiteralPath $tmpFile -Force -ErrorAction SilentlyContinue
    if ($LASTEXITCODE -ne 0) {
        throw "No se pudo agregar la regla de ingreso para $currentCidr."
    }
    Write-Host ("Regla agregada: {0}" -f $currentCidr)
}

$stale = $rules | Where-Object { $_.CidrIpv4 -ne $currentCidr }
foreach ($r in $stale) {
    $ruleId = $r.SecurityGroupRuleId
    & aws ec2 revoke-security-group-ingress --group-id $SecurityGroupId --security-group-rule-ids $ruleId --profile $Profile --region $Region --output json 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Write-Warning ("No se pudo retirar la regla antigua {0} ({1})" -f $r.CidrIpv4, $ruleId)
    }
    else {
        Write-Host ("Regla antigua retirada: {0}" -f $r.CidrIpv4)
    }
}

Write-Host ("OK - Acceso autorizado unicamente desde {0}" -f $currentCidr)
