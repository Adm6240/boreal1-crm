param([Parameter(Mandatory=$true)][string]$PythonExe,[Parameter(Mandatory=$true)][string]$RunAsUser)
$ErrorActionPreference='Stop'
$root=$PSScriptRoot
if (-not(Test-Path (Join-Path $root 'config.json'))) { throw 'Crie e valide config.json antes de instalar' }
if (-not(Test-Path $PythonExe)) { throw 'Informe o caminho completo de python.exe (Python 3.11 ou superior)' }
# Task runs on startup and restarts on failure; no interactive login required.
# Separate restricted account: no access to production, read backup only.
$cred=Get-Credential -UserName $RunAsUser -Message 'Conta dedicada ao integrador'
$action=New-ScheduledTaskAction -Execute $PythonExe -Argument ('"'+(Join-Path $root 'integrator.py')+'" --config "'+(Join-Path $root 'config.json')+'"') -WorkingDirectory $root
$trigger=New-ScheduledTaskTrigger -AtStartup
$settings=New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([timespan]::Zero) -MultipleInstances IgnoreNew -StartWhenAvailable
Register-ScheduledTask -TaskName 'Boreal Integrador Access' -Action $action -Trigger $trigger -Settings $settings -User $RunAsUser -Password $cred.GetNetworkCredential().Password -Description 'Leitura de backup offline Access para Workstation' | Out-Null
Write-Output 'Tarefa instalada. Inicie pelo Agendador após validar permissões e teste sem envio.'
