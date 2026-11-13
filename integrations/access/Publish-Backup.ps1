# Only publishes a pre-existing consistent offline backup. Does NOT back up production.
param(
 [Parameter(Mandatory=$true)][string]$OfflineBackup,
 [Parameter(Mandatory=$true)][datetimeoffset]$CapturedAt,
 [Parameter(Mandatory=$true)][string]$Destination,
 [Parameter(Mandatory=$true)][switch]$ConfirmConsistentBackup
)
$ErrorActionPreference='Stop'
if (-not $ConfirmConsistentBackup) { throw 'Confirme a origem: backup consistente e fechado' }
if ([IO.Path]::GetExtension($OfflineBackup) -ne '.accdb') { throw 'Arquivo .accdb obrigatório' }
if ($CapturedAt.UtcDateTime -gt [datetime]::UtcNow.AddMinutes(5)) { throw 'Data futura' }
[IO.Directory]::CreateDirectory($Destination) | Out-Null
$name = [guid]::NewGuid().ToString()+'.accdb'
$target=Join-Path $Destination $name
# Obtain an exclusive read handle on the OFFLINE backup. Refuse an in-use file.
$inputStream=[IO.File]::Open($OfflineBackup,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)
try {
 $outputStream=[IO.File]::Open($target,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
 try { $inputStream.CopyTo($outputStream) } finally { $outputStream.Dispose() }
} finally { $inputStream.Dispose() }
$manifest=@{file=$name;capturedAt=$CapturedAt.UtcDateTime.ToString('yyyy-MM-ddTHH:mm:ss.fffZ');consistentBackup=$true;sha256=(Get-FileHash -Algorithm SHA256 -LiteralPath $target).Hash.ToLowerInvariant()}
$tmp=Join-Path $Destination 'ready.pending.json';$ready=Join-Path $Destination 'ready.json'
[IO.File]::WriteAllText($tmp,($manifest|ConvertTo-Json),[Text.UTF8Encoding]::new($false))
if ([IO.File]::Exists($ready)) { [IO.File]::Replace($tmp,$ready,$null) } else { [IO.File]::Move($tmp,$ready) }
Write-Output 'Backup publicado. O original não foi aberto pelo Access nem editado.'
