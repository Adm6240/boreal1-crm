# Test ONLY: source is the user's isolated local copy. No production/UNC paths.
$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$c=[Console]::In.ReadToEnd()|ConvertFrom-Json
$source='C:\TesteBoreal\SistManut2015-2007.accdb'
if ($c.source -ne $source) { throw 'Este teste permite somente a copia local em C:\TesteBoreal.' }
Add-Type -AssemblyName System.Data
$work=Join-Path ([IO.Path]::GetTempPath()) ('boreal-services-'+[guid]::NewGuid())
[IO.Directory]::CreateDirectory($work)|Out-Null
$copy=Join-Path $work 'snapshot.accdb'
$conn=$null; $db=$null; $engine=$null; $td=$null; $cmd=$null; $reader=$null
try {
 # FileShare.Read blocks concurrent writers during the byte copy. If Access is
 # open for editing, stop and ask the user to save and close it. Never lock server.
 $inputStream=[IO.File]::Open($source,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
 try {
  $outputStream=[IO.File]::Open($copy,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try {$inputStream.CopyTo($outputStream)}finally{$outputStream.Dispose()}
 }finally{$inputStream.Dispose()}
 $before=(Get-FileHash -LiteralPath $copy -Algorithm SHA256).Hash
 # Inspect stored definition with DAO; reading TableDef.Connect does not refresh
 # a link. Refuse linked OS tables and fail closed if DAO inspection unavailable.
 $engine=New-Object -ComObject DAO.DBEngine.120
 $db=$engine.OpenDatabase($copy,$false,$true)
 $td=$db.TableDefs.Item('OS')
 if (-not [string]::IsNullOrEmpty([string]$td.Connect) -or (($td.Attributes -band 0x60000000) -ne 0)) {throw 'OS vinculada a outra fonte. Leitura cancelada.'}
 [Runtime.InteropServices.Marshal]::FinalReleaseComObject($td)|Out-Null;$td=$null
 $db.Close();[Runtime.InteropServices.Marshal]::FinalReleaseComObject($db)|Out-Null;$db=$null
 [Runtime.InteropServices.Marshal]::FinalReleaseComObject($engine)|Out-Null;$engine=$null
 $b=[System.Data.OleDb.OleDbConnectionStringBuilder]::new()
 $b['Provider']='Microsoft.ACE.OLEDB.12.0';$b['Data Source']=[string]$copy;$b['Mode']='Read';$b['Persist Security Info']=$false
 $conn=[System.Data.OleDb.OleDbConnection]::new($b.get_ConnectionString());$conn.Open()
 $cmd=$conn.CreateCommand();$cmd.CommandTimeout=120
 $cmd.CommandText='SELECT TOP 500001 [Código],[Status_OS],[Orçado_por],[E-mail_Orcamento_Data],[Finalizado_por],[E-mail_Fechamento_Data],[Valor_Orçado],[Valor_Cobrado] FROM [OS] WHERE [E-mail_Orcamento_Data] IS NOT NULL OR [E-mail_Fechamento_Data] IS NOT NULL ORDER BY [Código]'
 $zone=[TimeZoneInfo]::FindSystemTimeZoneById('E. South America Standard Time')
 $reader=$cmd.ExecuteReader();$rows=[Collections.Generic.List[object]]::new();$osCount=0;$excluded=0
 while($reader.Read()) {
  $osCount++;if($osCount -gt 500000){throw 'Mais de 500.000 OS no historico. Teste interrompido.'}
  $id=[string]$reader['Código'];if($id -notmatch '^\d{1,20}$'){throw 'Codigo de OS invalido.'}
  $status=if($reader['Status_OS'] -is [DBNull] -or [string]::IsNullOrWhiteSpace([string]$reader['Status_OS'])){'Nao informado'}else{[string]$reader['Status_OS']}
  foreach($spec in @(@('budget','Orçado_por','E-mail_Orcamento_Data'),@('closure','Finalizado_por','E-mail_Fechamento_Data'))) {
   $value=$reader[$spec[2]]
   if($value -is [DBNull]){continue}
   if($value -isnot [datetime]){throw 'Data precisa ser Date/Time.'}
   if($value.Year -lt 1900 -or $value.Year -gt 2100){throw 'Data fora do intervalo 1900 a 2100. Confira o Access.'}
   if($reader[$spec[1]] -is [DBNull] -or [string]::IsNullOrWhiteSpace([string]$reader[$spec[1]])){$excluded++;continue}
   $local=[datetime]::SpecifyKind($value,[DateTimeKind]::Unspecified)
   $at=[TimeZoneInfo]::ConvertTimeToUtc($local,$zone).ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
   $amountColumn=if($spec[0] -eq 'budget'){'Valor_Orçado'}else{'Valor_Cobrado'}
   $amount=$reader[$amountColumn];$cents=$null
   if($amount -isnot [DBNull]){
    if($amount -isnot [decimal] -and $amount -isnot [double] -and $amount -isnot [int] -and $amount -isnot [long]){throw 'Valor monetario precisa ser numerico.'}
    $rounded=[decimal]::Round(([decimal]$amount)*100,0,[MidpointRounding]::AwayFromZero)
    if([decimal]::Abs($rounded) -gt 1000000000){throw 'Valor monetario acima do limite por OS. Confira o Access.'}
    $cents=[long]$rounded
   }
   $rows.Add(@{id=$id+':'+$spec[0];number=$id;serviceType=$spec[0];technician=([string]$reader[$spec[1]]).Trim();completedAt=$at;status=$status;quantity=1;amountCents=$cents})
  }
 }
 $reader.Close();$reader=$null;$cmd.Dispose();$cmd=$null;$conn.Dispose();$conn=$null
 if((Get-FileHash -LiteralPath $copy -Algorithm SHA256).Hash -ne $before){throw 'Copia de trabalho alterada durante a leitura. Envio cancelado.'}
 @{rows=@($rows.ToArray());sourceOS=$osCount;excludedMissingAuthor=$excluded;capturedAt=[datetime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ')}|ConvertTo-Json -Depth 6 -Compress
} finally {
 if($reader){$reader.Dispose()};if($cmd){$cmd.Dispose()};if($conn){$conn.Dispose()}
 if($td){[Runtime.InteropServices.Marshal]::FinalReleaseComObject($td)|Out-Null}
 if($db){$db.Close();[Runtime.InteropServices.Marshal]::FinalReleaseComObject($db)|Out-Null}
 if($engine){[Runtime.InteropServices.Marshal]::FinalReleaseComObject($engine)|Out-Null}
 [GC]::Collect();[GC]::WaitForPendingFinalizers()
 if([IO.Directory]::Exists($work)){[IO.Directory]::Delete($work,$true)}
}
