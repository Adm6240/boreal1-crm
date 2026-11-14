# Windows PowerShell 5.1; JSON stdin, UTF-8 JSON stdout. Never receives production path.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$c = [Console]::In.ReadToEnd() | ConvertFrom-Json
if ($c.provider -notin @('Microsoft.ACE.OLEDB.12.0','Microsoft.ACE.OLEDB.16.0')) { throw 'Provedor inválido' }
if ([IO.Path]::GetFileName($c.path) -ne 'snapshot.accdb') { throw 'Somente cópia de trabalho' }
Add-Type -AssemblyName System.Data
$b = [System.Data.OleDb.OleDbConnectionStringBuilder]::new()
$b.Provider = $c.provider
$b['Data Source'] = $c.path
$b['Mode'] = 'Read'
$b['Persist Security Info'] = $false
$conn = [System.Data.OleDb.OleDbConnection]::new($b.ConnectionString)
try {
 $conn.Open()
 # Fail closed: type 1 only (local tables). Never query linked tables/queries,
 # which could reach the original production DB even from an offline copy.
 $cmd = $conn.CreateCommand()
 $cmd.CommandText = 'SELECT [Name], [Type] FROM [MSysObjects] WHERE [Type]=1 AND [Flags]=0'
 $r = $cmd.ExecuteReader(); $local = @()
 while ($r.Read()) { $local += [string]$r.GetValue(0) }; $r.Close(); $cmd.Dispose()
 if ($c.inspect) {
  $result = @()
  foreach ($name in $local) {
   $columns = $conn.GetOleDbSchemaTable([System.Data.OleDb.OleDbSchemaGuid]::Columns, @($null,$null,$name,$null))
   $result += @{table=$name; columns=@($columns.Rows | ForEach-Object { $_.COLUMN_NAME })}
  }
  ConvertTo-Json -InputObject @($result) -Depth 6 -Compress
 } else {
  if ($c.table -notin $local) { throw 'Tabela não local ou não encontrada; consultas e vínculos não são permitidos' }
  function Identifier([string]$v) { if ([string]::IsNullOrWhiteSpace($v) -or $v.Length -gt 128 -or $v.Contains(']') -or $v.Contains('[') -or $v.Contains(';')) { throw 'Identificador inválido' }; return '['+$v+']' }
  $allowed = @('id','number','technician','status','openedAt','startedAt','completedAt','equipment','serial','serviceType','quantity')
  $select = @(); $properties = @($c.fields.PSObject.Properties)
  foreach ($f in $properties) {
   if ($f.Name -notin $allowed) { throw 'Campo não permitido' }
   $select += (Identifier ([string]$f.Value)) + ' AS ' + (Identifier $f.Name)
  }
  $zone = [TimeZoneInfo]::FindSystemTimeZoneById($c.timeZone)
  $cmd = $conn.CreateCommand(); $cmd.CommandTimeout=120
  $cmd.CommandText = 'SELECT TOP 100001 '+($select -join ',')+' FROM '+(Identifier $c.table)
  $r = $cmd.ExecuteReader(); $result = [System.Collections.Generic.List[object]]::new()
  while ($r.Read()) {
   if ($result.Count -ge 100000) { throw 'Limite de 100.000 linhas excedido' }
   $row = [ordered]@{}
   foreach ($f in $properties) {
    $v = $r[$f.Name]
    if ($v -is [DBNull]) { $row[$f.Name]=$null }
    elseif ($f.Name -in @('openedAt','startedAt','completedAt')) {
     if ($v -isnot [datetime]) { throw 'Campo de data precisa ser Date/Time no Access' }
     $unspecified=[datetime]::SpecifyKind($v,[DateTimeKind]::Unspecified)
     if ($zone.IsInvalidTime($unspecified) -or $zone.IsAmbiguousTime($unspecified)) { throw 'Data local ambígua; revisar registro' }
     $row[$f.Name]=[TimeZoneInfo]::ConvertTimeToUtc($unspecified,$zone).ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
    } elseif ($f.Name -eq 'quantity') { if ([decimal]$v -ne [math]::Truncate([decimal]$v)) { throw 'Quantidade fracionária' };$row[$f.Name]=[int]$v }
    else { $row[$f.Name]=[string]$v }
   }
   $result.Add($row)
  }
  $r.Close(); $cmd.Dispose()
  ConvertTo-Json -InputObject @($result.ToArray()) -Depth 5 -Compress
 }
} finally { $conn.Dispose() }
