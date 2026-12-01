#requires -Version 5.1
<#
.SYNOPSIS
  Registra una tarea programada de Windows que ejecuta Update-PgAdminIp.ps1
  al iniciar sesion y luego cada 30 minutos.

.DESCRIPTION
  Ejecutar una sola vez (como usuario administrador de la maquina):
    powershell -NoProfile -ExecutionPolicy Bypass -File .\Register-PgAdminIpTask.ps1
#>

[CmdletBinding()]
param(
    [string]$ScriptPath = (Join-Path $PSScriptRoot "Update-PgAdminIp.ps1"),
    [int]   $IntervalMinutes = 30
)

if (-not (Test-Path -LiteralPath $ScriptPath)) {
    throw "No se encontro el script: $ScriptPath"
}

$action = New-ScheduledTaskAction `
    -Execute "powershell.exe" `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$ScriptPath`""

$logonTrigger = New-ScheduledTaskTrigger -AtLogOn

$periodicTrigger = New-ScheduledTaskTrigger `
    -Once -At (Get-Date) `
    -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes) `
    -RepetitionDuration (New-TimeSpan -Days 3650)

$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 5)

Register-ScheduledTask `
    -TaskName "PgAdminIpUpdater" `
    -Action $action `
    -Trigger @($logonTrigger, $periodicTrigger) `
    -Settings $settings `
    -Description "Actualiza la IP autorizada para el proxy pgAdmin (TCP 5432)" `
    -Force | Out-Null

Write-Host "Tarea programada 'PgAdminIpUpdater' registrada (logon + cada $IntervalMinutes min)."
