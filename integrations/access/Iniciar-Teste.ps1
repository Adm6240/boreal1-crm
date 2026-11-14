param([switch]$SemEnvio)
$ErrorActionPreference='Stop'
if(-not(Test-Path -LiteralPath 'C:\TesteBoreal\SistManut2015-2007.accdb')){throw 'Copia local nao encontrada em C:\TesteBoreal.'}
Set-Location $PSScriptRoot
$python=(Get-Command python -ErrorAction Stop).Source
if($SemEnvio){ & $python (Join-Path $PSScriptRoot 'local_test.py') --dry-run;exit $LASTEXITCODE }
Write-Host 'Gere a chave no Workstation: Manutencao > Integracao de O.S. > Gerar/substituir chave.'
Write-Host 'Cole a chave somente neste prompt local; nao envie pelo chat.'
$secret=Read-Host 'Chave do integrador (entrada oculta)' -AsSecureString
$ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
try {
 $env:BOREAL_INTEGRATOR_TOKEN=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
 & $python (Join-Path $PSScriptRoot 'local_test.py')
}finally{
 Remove-Item Env:BOREAL_INTEGRATOR_TOKEN -ErrorAction SilentlyContinue
 [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
}
