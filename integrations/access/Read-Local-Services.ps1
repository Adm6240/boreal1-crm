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
 [Console]::Error.WriteLine('Copiando a base local...')
 $inputStream=[IO.File]::Open($source,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
 try {
  $outputStream=[IO.File]::Open($copy,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try {$inputStream.CopyTo($outputStream)}finally{$outputStream.Dispose()}
 }finally{$inputStream.Dispose()}
 [Console]::Error.WriteLine('Copia concluida. Verificando integridade...')
 $before=(Get-FileHash -LiteralPath $copy -Algorithm SHA256).Hash
 # Inspect stored definition with DAO; reading TableDef.Connect does not refresh
 # a link. Refuse linked OS tables and fail closed if DAO inspection unavailable.
 $engine=New-Object -ComObject DAO.DBEngine.120
 $db=$engine.OpenDatabase($copy,$false,$true)
 $td=$db.TableDefs.Item('OS')
 if (-not [string]::IsNullOrEmpty([string]$td.Connect) -or (($td.Attributes -band 0x60000000) -ne 0)) {throw 'OS vinculada a outra fonte. Leitura cancelada.'}
 [Runtime.InteropServices.Marshal]::FinalReleaseComObject($td)|Out-Null;$td=$null
 foreach($tableName in @('Equipamentos','Tipo_Modelo','Preços')){$check=$db.TableDefs.Item($tableName);try{if(-not [string]::IsNullOrEmpty([string]$check.Connect) -or (($check.Attributes -band 0x60000000) -ne 0)){throw 'Tabela auxiliar vinculada. Leitura cancelada.'}}finally{[Runtime.InteropServices.Marshal]::FinalReleaseComObject($check)|Out-Null}}
 $db.Close();[Runtime.InteropServices.Marshal]::FinalReleaseComObject($db)|Out-Null;$db=$null
 [Runtime.InteropServices.Marshal]::FinalReleaseComObject($engine)|Out-Null;$engine=$null
 $b=[System.Data.OleDb.OleDbConnectionStringBuilder]::new()
 $b['Provider']='Microsoft.ACE.OLEDB.12.0';$b['Data Source']=[string]$copy;$b['Mode']='Read';$b['Persist Security Info']=$false
 $conn=[System.Data.OleDb.OleDbConnection]::new($b.get_ConnectionString());$conn.Open()
 function Read-Aux([string]$sql,[string[]]$names){
  [Console]::Error.WriteLine('Lendo cadastro auxiliar...')
  $ac=$conn.CreateCommand();$ac.CommandText=$sql;$ac.CommandTimeout=300;$ar=$null;$list=[Collections.Generic.List[object]]::new()
  try{$ar=$ac.ExecuteReader();while($ar.Read()){if($list.Count -ge 500000){throw 'Tabela auxiliar acima do limite.'};$obj=@{};foreach($name in $names){$v=$ar[$name];$obj[$name]=if($v -is [DBNull]){$null}elseif($v -is [datetime]){$v.ToString('yyyy-MM-dd')}else{$v}};$list.Add($obj)}}finally{if($ar){$ar.Dispose()};$ac.Dispose()};return ,$list.ToArray()
 }
 $equipment=Read-Aux 'SELECT [Num_Serie],[Código_Tipo_modelo],[Data_Venda],[Garantia_Venda] FROM [Equipamentos]' @('Num_Serie','Código_Tipo_modelo','Data_Venda','Garantia_Venda')
 $models=Read-Aux 'SELECT [Código],[Tipo_Modelo] FROM [Tipo_Modelo]' @('Código','Tipo_Modelo')
 $prices=Read-Aux 'SELECT [Part Number],[Serviço] FROM [Preços]' @('Part Number','Serviço')
 $cmd=$conn.CreateCommand();$cmd.CommandTimeout=120
 $cmd.CommandText='SELECT TOP 500001 [Código],[Status],[N_Serie],[Data_Entrada],[Status_OS],[Orçado_por],[E-mail_Orcamento_Data],[Finalizado_por],[E-mail_Fechamento_Data],[Valor_Orçado],[Valor_Cobrado],[Data_Lib_Despacho],[Data_Conh_Saida],[Data_Entrega],[Defeito_Reclamado],[PN_Peça_1],[Valor_Peça_1],[Peça_1_MauUso],[PN_Peça_2],[Valor_Peça_2],[Peça_2_MauUso],[PN_Peça_3],[Valor_Peça_3],[Peça_3_MauUso],[PN_Peça_4],[Valor_Peça_4],[Peça_4_MauUso],[PN_Peça_5],[Valor_Peça_5],[Peça_5_MauUso],[PN_Peça_6],[Valor_Peça_6],[Peça_6_MauUso],[PN_Peça_7],[Valor_Peça_7],[Peça_7_MauUso],[PN_Peça_8],[Valor_Peça_8],[Peça_8_MauUso],[PN_Peça_9],[Valor_Peça_9],[Peça_9_MauUso] FROM [OS] ORDER BY [Código]'
 $zone=[TimeZoneInfo]::FindSystemTimeZoneById('E. South America Standard Time')
 $reader=$cmd.ExecuteReader();$rows=[Collections.Generic.List[object]]::new();$osCount=0;$excluded=0
 while($reader.Read()) {
  $osCount++;if(($osCount % 10000) -eq 0){[Console]::Error.WriteLine(('OS lidas: '+$osCount))};if($osCount -gt 500000){throw 'Mais de 500.000 OS no historico. Teste interrompido.'}
  $id=[string]$reader['Código'];if($id -notmatch '^\d{1,20}$'){throw 'Codigo de OS invalido.'}
  $status=if($reader['Status_OS'] -is [DBNull] -or [string]::IsNullOrWhiteSpace([string]$reader['Status_OS'])){'Nao informado'}else{[string]$reader['Status_OS']}
  $category=if($reader['Status'] -is [DBNull]){''}else{([string]$reader['Status']).Trim()}
  $serial=if($reader['N_Serie'] -is [DBNull]){''}else{([string]$reader['N_Serie']).Trim()}
  $entry=$null;$ev=$reader['Data_Entrada']
  if($ev -is [datetime] -and $ev.Year -ge 1900 -and $ev.Year -le 2100){$entry=$ev.ToString('yyyy-MM-dd')}
  $receipt=@{id=$id+':receipt';number=$id;serviceType='receipt';technician='Sem atribuicao (entrada)';completedAt=$null;status=$status;quantity=1;amountCents=$null;category=$category;entryDate=$entry;serial=$serial}
  foreach($pair in @(@('budgetDate','E-mail_Orcamento_Data'),@('closureDate','E-mail_Fechamento_Data'),@('releaseDate','Data_Lib_Despacho'),@('dispatchDate','Data_Conh_Saida'),@('deliveryDate','Data_Entrega'))){$v=$reader[$pair[1]];$receipt[$pair[0]]=if($v -is [datetime] -and $v.Year -ge 1900 -and $v.Year -le 2100){$v.ToString('yyyy-MM-dd')}else{$null}}
  $receipt['defect']=if($reader['Defeito_Reclamado'] -is [DBNull]){''}else{[string]$reader['Defeito_Reclamado']}
  $parts=@();foreach($n in 1..9){$pv=$reader['Valor_Peça_'+$n];$parts+=@{pn=if($reader['PN_Peça_'+$n] -is [DBNull]){''}else{[string]$reader['PN_Peça_'+$n]};value=if($pv -is [DBNull]){$null}else{([decimal]$pv).ToString([Globalization.CultureInfo]::InvariantCulture)};misuse=($reader['Peça_'+$n+'_MauUso'] -eq $true)}}
  $receipt['parts']=$parts;$rows.Add($receipt)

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
    if([Math]::Abs([decimal]$rounded) -gt 1000000000){throw 'Valor monetario acima do limite por OS. Confira o Access.'}
    $cents=[long]$rounded
   }
   $rows.Add(@{id=$id+':'+$spec[0];number=$id;serviceType=$spec[0];technician=([string]$reader[$spec[1]]).Trim();completedAt=$at;status=$status;quantity=1;amountCents=$cents;category=$category;entryDate=$entry;serial=$serial})
  }
 }
 $reader.Close();$reader=$null;$cmd.Dispose();$cmd=$null;$conn.Dispose();$conn=$null
 if((Get-FileHash -LiteralPath $copy -Algorithm SHA256).Hash -ne $before){throw 'Copia de trabalho alterada durante a leitura. Envio cancelado.'}
 [Console]::Error.WriteLine('Leitura concluida. Preparando dados para envio...')
 @{equipment=$equipment;models=$models;prices=$prices;rows=@($rows.ToArray());sourceOS=$osCount;excludedMissingAuthor=$excluded;capturedAt=[datetime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ')}|ConvertTo-Json -Depth 6 -Compress
} catch {
 [Console]::Error.WriteLine(('Falha no leitor, linha '+$_.InvocationInfo.ScriptLineNumber+': '+$_.Exception.Message))
 throw
} finally {
 if($reader){$reader.Dispose()};if($cmd){$cmd.Dispose()};if($conn){$conn.Dispose()}
 if($td){[Runtime.InteropServices.Marshal]::FinalReleaseComObject($td)|Out-Null}
 if($db){$db.Close();[Runtime.InteropServices.Marshal]::FinalReleaseComObject($db)|Out-Null}
 if($engine){[Runtime.InteropServices.Marshal]::FinalReleaseComObject($engine)|Out-Null}
 [GC]::Collect();[GC]::WaitForPendingFinalizers()
 if([IO.Directory]::Exists($work)){[IO.Directory]::Delete($work,$true)}
}
