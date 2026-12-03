// Auxiliar da caixa de envio (A7): o script do Windows PowerShell 5.1 que o app grava na pasta da
// caixa e roda a cada uso (services/mailbox.js). Fica aqui, num módulo, porque o artefato não tem
// servidor: quem fala SMTP, IMAP e DNS é este processo, no computador do usuário.
// Regras do texto abaixo: nada de crase (o template do JavaScript terminaria) nem de "${".
export const CAIXA_PS1_VERSION = 1;

export const CAIXA_PS1 = String.raw`# Auxiliar da caixa de envio do Prospector (A7, ADR-0022). O app grava este arquivo a cada uso.
# Pedido: JSON em base64 pela entrada padrão. Resposta: JSON em base64 pela saída padrão.
# - A senha fica só neste computador, protegida pelo DPAPI do Windows (só esta conta de usuário a
#   abre) e presa aos servidores e ao usuário em que foi digitada.
# - Nada de senha, conversa com o servidor ou mensagem dele em arquivo, log ou resposta.
# - Servidor só por nome público que resolva só para IP público; TLS 1.2 ou mais, certificado
#   conferido pelo nome. Login SMTP só depois do TLS (465 direto, 587 com STARTTLS obrigatório).
# - O único envio é o teste para a caixa que o login prova (destinatário calculado aqui).
param([switch]$SoFuncoes)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2
Add-Type -AssemblyName System.Security
Add-Type -AssemblyName System.Web.Extensions

$Json = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$Json.MaxJsonLength = 16777216
$SecretPath = Join-Path $PSScriptRoot 'senha.dpapi'
$Entropy = [Text.Encoding]::UTF8.GetBytes('prospector-claude/caixa/v1')
$ConnectMs = 15000
$SocketMs = 30000
$Crlf = [string][char]13 + [char]10
$Utf8 = New-Object Text.UTF8Encoding($false)
$HostPattern = '^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'
$TxtPattern = '^(?=.{1,253}$)([a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'
$EmailPattern = '^[a-z0-9._%+-]{1,64}@([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'

function Get-Field($map, [string]$key) {
  if ($null -ne $map -and $map -is [Collections.IDictionary] -and $map.ContainsKey($key)) { return $map[$key] }
  return $null
}

function Get-Text($map, [string]$key, [int]$max) {
  $value = Get-Field $map $key
  if ($null -eq $value) { return '' }
  $text = [string]$value
  if ($text.Length -gt $max) { throw 'campo' }
  return $text
}

function ConvertTo-B64([string]$text) { return [Convert]::ToBase64String($Utf8.GetBytes($text)) }

# ---------------------------------------------------------------------------------------------
# Rede: nome público, IP público, TCP com prazo, TLS 1.2+
# ---------------------------------------------------------------------------------------------

function Test-PublicIp([Net.IPAddress]$ip) {
  if ($ip.IsIPv4MappedToIPv6) { $ip = $ip.MapToIPv4() }
  $b = $ip.GetAddressBytes()
  if ($ip.AddressFamily -eq [Net.Sockets.AddressFamily]::InterNetwork) {
    $a = [int]$b[0]; $c = [int]$b[1]; $d = [int]$b[2]
    if ($a -eq 0 -or $a -eq 10 -or $a -eq 127 -or $a -ge 224) { return $false }
    if ($a -eq 100 -and $c -ge 64 -and $c -le 127) { return $false }
    if ($a -eq 169 -and $c -eq 254) { return $false }
    if ($a -eq 172 -and $c -ge 16 -and $c -le 31) { return $false }
    if ($a -eq 192 -and $c -eq 168) { return $false }
    if ($a -eq 192 -and $c -eq 0 -and ($d -eq 0 -or $d -eq 2)) { return $false }
    if ($a -eq 198 -and ($c -eq 18 -or $c -eq 19)) { return $false }
    if ($a -eq 198 -and $c -eq 51 -and $d -eq 100) { return $false }
    if ($a -eq 203 -and $c -eq 0 -and $d -eq 113) { return $false }
    return $true
  }
  if ($ip.AddressFamily -eq [Net.Sockets.AddressFamily]::InterNetworkV6) {
    if ($ip.IsIPv6LinkLocal -or $ip.IsIPv6SiteLocal -or $ip.IsIPv6Multicast) { return $false }
    if ($b[0] -eq 0x20 -and $b[1] -eq 0x01 -and $b[2] -eq 0x0d -and $b[3] -eq 0xb8) { return $false }
    # Só unicast global (2000::/3): fora disso ficam loopback, ULA, NAT64 e o resto.
    return (([int]$b[0] -band 0xe0) -eq 0x20)
  }
  return $false
}

function Get-HostName([string]$name) {
  $clean = $name.Trim().ToLowerInvariant().TrimEnd('.')
  if ($clean -notmatch $HostPattern) { throw 'host' }
  return $clean
}

function Resolve-Public([string]$name) {
  $all = @([Net.Dns]::GetHostAddresses($name))
  if ($all.Count -eq 0) { throw 'host' }
  # Um endereço interno na resposta, mesmo junto de públicos, recusa o servidor inteiro.
  foreach ($ip in $all) { if (-not (Test-PublicIp $ip)) { throw 'host' } }
  $v4 = @($all | Where-Object { $_.AddressFamily -eq [Net.Sockets.AddressFamily]::InterNetwork })
  if ($v4.Count -gt 0) { return $v4[0] }
  return $all[0]
}

function Open-Tcp([Net.IPAddress]$ip, [int]$port) {
  $tcp = New-Object Net.Sockets.TcpClient($ip.AddressFamily)
  try {
    $task = $tcp.ConnectAsync($ip, $port)
    if (-not $task.Wait($ConnectMs)) { throw 'prazo' }
  } catch {
    $tcp.Close()
    throw
  }
  $tcp.ReceiveTimeout = $SocketMs
  $tcp.SendTimeout = $SocketMs
  return $tcp
}

function Start-Tls($inner, [string]$name) {
  $ssl = New-Object Net.Security.SslStream($inner, $false)
  $ssl.ReadTimeout = $SocketMs
  $ssl.WriteTimeout = $SocketMs
  $protocols = [Security.Authentication.SslProtocols]::Tls12
  try { $protocols = $protocols -bor [Security.Authentication.SslProtocols]::Tls13 } catch { }
  # O certificado é conferido pelo nome do servidor (não pelo IP); sem consulta de revogação,
  # como o Prospector (uma lista fora do ar não derruba o teste).
  $ssl.AuthenticateAsClient($name, $null, $protocols, $false)
  if ([int]$ssl.SslProtocol -lt [int][Security.Authentication.SslProtocols]::Tls12) {
    throw (New-Object Security.Authentication.AuthenticationException('tls'))
  }
  return $ssl
}

function Read-Line($stream) {
  $buffer = New-Object IO.MemoryStream
  while ($true) {
    $byte = $stream.ReadByte()
    if ($byte -lt 0) { throw (New-Object IO.EndOfStreamException) }
    if ($byte -eq 10) { break }
    if ($byte -ne 13) { $buffer.WriteByte([byte]$byte) }
    if ($buffer.Length -gt 65536) { throw 'linha' }
  }
  return $Utf8.GetString($buffer.ToArray())
}

function Send-Line($stream, [string]$text) {
  $bytes = $Utf8.GetBytes($text + $Crlf)
  $stream.Write($bytes, 0, $bytes.Length)
  $stream.Flush()
}

function Get-Outcome($record) {
  $e = $record.Exception
  while ($null -ne $e) {
    if ($e -is [Security.Authentication.AuthenticationException]) { return 'tls_failed' }
    $e = $e.InnerException
  }
  return 'unreachable'
}

# ---------------------------------------------------------------------------------------------
# SMTP
# ---------------------------------------------------------------------------------------------

function Read-Reply($stream) {
  $lines = New-Object Collections.Generic.List[string]
  while ($true) {
    $line = Read-Line $stream
    if ($line -notmatch '^\d{3}([ -]|$)') { throw 'smtp' }
    $lines.Add($line)
    if ($line.Length -eq 3 -or $line[3] -eq ' ') { break }
    if ($lines.Count -gt 100) { throw 'smtp' }
  }
  return @{ Code = [int]$line.Substring(0, 3); Lines = $lines.ToArray() }
}

function Send-Smtp($stream, [string]$command) {
  Send-Line $stream $command
  return Read-Reply $stream
}

function Get-Extensions($reply) {
  $list = New-Object Collections.Generic.List[string]
  for ($i = 1; $i -lt $reply.Lines.Count; $i++) {
    $line = $reply.Lines[$i]
    if ($line.Length -gt 4) { $list.Add($line.Substring(4).Trim().ToUpperInvariant()) }
  }
  return ,$list.ToArray()
}

function Get-AuthMechanisms($reply) {
  $mechs = New-Object Collections.Generic.List[string]
  foreach ($ext in (Get-Extensions $reply)) {
    if ($ext -match '^AUTH[ =](.*)$') {
      foreach ($m in ($Matches[1] -split '\s+')) { if ($m) { $mechs.Add($m) } }
    }
  }
  return ,$mechs.ToArray()
}

function Get-HeloName([string]$user) {
  $at = $user.LastIndexOf('@')
  if ($at -ge 0) {
    $domain = $user.Substring($at + 1).ToLowerInvariant()
    if ($domain -match $HostPattern) { return $domain }
  }
  return 'localhost'
}

# Conversa SMTP depois da conexão. $secured: a conexão já é TLS (porta 465).
function Invoke-SmtpSession($stream, [string]$name, [bool]$secured, [string]$user, [string]$password, $mail) {
  $reply = Read-Reply $stream
  if ($reply.Code -ne 220) { return 'unreachable' }
  $helo = 'EHLO ' + (Get-HeloName $user)
  $reply = Send-Smtp $stream $helo
  if ($reply.Code -ne 250) { return 'unreachable' }
  if (-not $secured) {
    if (-not ((Get-Extensions $reply) -contains 'STARTTLS')) { return 'tls_failed' }
    $reply = Send-Smtp $stream 'STARTTLS'
    if ($reply.Code -ne 220) { return 'tls_failed' }
    $stream = Start-Tls $stream $name
    $reply = Send-Smtp $stream $helo
    if ($reply.Code -ne 250) { return 'unreachable' }
  }
  $mechs = Get-AuthMechanisms $reply
  if ($mechs -contains 'PLAIN') {
    $reply = Send-Smtp $stream ('AUTH PLAIN ' + (ConvertTo-B64 ([string][char]0 + $user + [char]0 + $password)))
  } elseif ($mechs -contains 'LOGIN') {
    $reply = Send-Smtp $stream 'AUTH LOGIN'
    if ($reply.Code -eq 334) { $reply = Send-Smtp $stream (ConvertTo-B64 $user) }
    if ($reply.Code -eq 334) { $reply = Send-Smtp $stream (ConvertTo-B64 $password) }
  } else {
    $reply = @{ Code = 0 }
  }
  if ($reply.Code -ne 235) {
    try { [void](Send-Smtp $stream 'QUIT') } catch { }
    return 'auth_failed'
  }
  $result = 'ok'
  if ($null -ne $mail) { $result = Send-Mail $stream $mail }
  try { [void](Send-Smtp $stream 'QUIT') } catch { }
  return $result
}

function Send-Mail($stream, $mail) {
  $reply = Send-Smtp $stream ('MAIL FROM:<' + $mail.From + '>')
  if ($reply.Code -ne 250) { return 'rejected' }
  $reply = Send-Smtp $stream ('RCPT TO:<' + $mail.To + '>')
  if ($reply.Code -ne 250 -and $reply.Code -ne 251) { return 'rejected' }
  $reply = Send-Smtp $stream 'DATA'
  if ($reply.Code -ne 354) { return 'rejected' }
  $builder = New-Object Text.StringBuilder
  foreach ($line in $mail.Lines) {
    if ($line.StartsWith('.')) { [void]$builder.Append('.') }
    [void]$builder.Append($line).Append($Crlf)
  }
  [void]$builder.Append('.').Append($Crlf)
  $bytes = $Utf8.GetBytes($builder.ToString())
  $stream.Write($bytes, 0, $bytes.Length)
  $stream.Flush()
  $reply = Read-Reply $stream
  if ($reply.Code -ne 250) { return 'rejected' }
  return 'sent'
}

function Invoke-Smtp($server, [string]$user, [string]$password, $mail) {
  $name = Get-HostName (Get-Text $server 'host' 253)
  $port = [int](Get-Field $server 'port')
  if ($port -ne 465 -and $port -ne 587) { return 'unreachable' }
  $tcp = Open-Tcp (Resolve-Public $name) $port
  try {
    $stream = $tcp.GetStream()
    $secured = ($port -eq 465)
    if ($secured) { $stream = Start-Tls $stream $name }
    return Invoke-SmtpSession $stream $name $secured $user $password $mail
  } finally {
    $tcp.Close()
  }
}

# ---------------------------------------------------------------------------------------------
# IMAP (só o login: entra e sai, sem abrir pasta nem ler mensagem)
# ---------------------------------------------------------------------------------------------

function Read-Tagged($stream, [string]$tag) {
  $untagged = New-Object Collections.Generic.List[string]
  for ($i = 0; $i -lt 500; $i++) {
    $line = Read-Line $stream
    if ($line.StartsWith($tag + ' ')) {
      $status = ($line.Substring($tag.Length + 1) -split ' ', 2)[0].ToUpperInvariant()
      return @{ Status = $status; Untagged = $untagged.ToArray() }
    }
    $untagged.Add($line)
  }
  throw 'imap'
}

function Test-ImapQuotable([string]$text) { return ($text -match '^[\x20-\x7e]*$') }

function ConvertTo-ImapQuoted([string]$text) {
  return '"' + ($text -replace '\\', '\\' -replace '"', '\"') + '"'
}

function Invoke-ImapSession($stream, [string]$user, [string]$password) {
  $greeting = Read-Line $stream
  if ($greeting -notmatch '^\* OK') { return 'unreachable' }
  Send-Line $stream 'a1 CAPABILITY'
  $cap = Read-Tagged $stream 'a1'
  if ($cap.Status -ne 'OK') { return 'unreachable' }
  $caps = ' ' + ((@($cap.Untagged | Where-Object { $_ -match '^\* CAPABILITY ' }) -join ' ').ToUpperInvariant()) + ' '
  $login = $null
  if ($caps.Contains(' AUTH=PLAIN ')) {
    Send-Line $stream 'a2 AUTHENTICATE PLAIN'
    $line = Read-Line $stream
    if ($line.StartsWith('+')) {
      Send-Line $stream (ConvertTo-B64 ([string][char]0 + $user + [char]0 + $password))
      $login = Read-Tagged $stream 'a2'
    } elseif ($line.StartsWith('a2 ')) {
      $login = @{ Status = ($line.Substring(3) -split ' ', 2)[0].ToUpperInvariant() }
    } else {
      return 'unreachable'
    }
  } elseif (-not $caps.Contains(' LOGINDISABLED ') -and (Test-ImapQuotable $user) -and (Test-ImapQuotable $password)) {
    Send-Line $stream ('a2 LOGIN ' + (ConvertTo-ImapQuoted $user) + ' ' + (ConvertTo-ImapQuoted $password))
    $login = Read-Tagged $stream 'a2'
  } else {
    return 'auth_failed'
  }
  try {
    Send-Line $stream 'a3 LOGOUT'
    [void](Read-Tagged $stream 'a3')
  } catch { }
  if ($login.Status -eq 'OK') { return 'ok' }
  if ($login.Status -eq 'NO') { return 'auth_failed' }
  return 'unreachable'
}

function Invoke-Imap($server, [string]$user, [string]$password) {
  $name = Get-HostName (Get-Text $server 'host' 253)
  $port = [int](Get-Field $server 'port')
  if ($port -ne 993) { return 'unreachable' }
  $tcp = Open-Tcp (Resolve-Public $name) $port
  try {
    $stream = Start-Tls $tcp.GetStream() $name
    return Invoke-ImapSession $stream $user $password
  } finally {
    $tcp.Close()
  }
}

# ---------------------------------------------------------------------------------------------
# DNS público (TXT para SPF, DMARC e DKIM)
# ---------------------------------------------------------------------------------------------

function Get-Txt([string]$name) {
  $clean = $name.Trim().ToLowerInvariant().TrimEnd('.')
  if ($clean -notmatch $TxtPattern) { return @{ status = 'error'; records = @() } }
  try {
    $answers = @(Resolve-DnsName -Name $clean -Type TXT -DnsOnly -QuickTimeout -ErrorAction Stop)
    $records = New-Object Collections.Generic.List[string]
    foreach ($answer in $answers) {
      if ($answer.Section -eq 'Answer' -and $answer.Type -eq 'TXT' -and $records.Count -lt 20) {
        $records.Add((@($answer.Strings) -join ''))
      }
    }
    if ($records.Count -gt 0) { return @{ status = 'found'; records = $records.ToArray() } }
    return @{ status = 'missing'; records = @() }
  } catch {
    # 9003: o nome não existe; 9501: existe, sem registro desse tipo. O resto: o DNS falhou.
    $code = 0
    $e = $_.Exception
    while ($null -ne $e) {
      if ($e -is [ComponentModel.Win32Exception]) { $code = $e.NativeErrorCode; break }
      $e = $e.InnerException
    }
    if ($code -eq 9003 -or $code -eq 9501) { return @{ status = 'missing'; records = @() } }
    return @{ status = 'error'; records = @() }
  }
}

# ---------------------------------------------------------------------------------------------
# Senha: DPAPI desta conta do Windows, presa aos servidores e ao usuário
# ---------------------------------------------------------------------------------------------

function Save-Secret([string]$password, [string]$bind) {
  $bytes = $Utf8.GetBytes($password)
  $blob = [Security.Cryptography.ProtectedData]::Protect($bytes, $Entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
  [Array]::Clear($bytes, 0, $bytes.Length)
  $setAt = [DateTime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'")
  $doc = @{ v = 1; bind = $bind; setAt = $setAt; blob = [Convert]::ToBase64String($blob) }
  [IO.File]::WriteAllText($SecretPath, $Json.Serialize($doc), $Utf8)
  return $setAt
}

function Read-Secret([string]$bind) {
  if (-not [IO.File]::Exists($SecretPath)) { return $null }
  $doc = $Json.DeserializeObject([IO.File]::ReadAllText($SecretPath, $Utf8))
  if ([string](Get-Field $doc 'bind') -ne $bind) { return $null }
  $blob = [Convert]::FromBase64String([string](Get-Field $doc 'blob'))
  $bytes = [Security.Cryptography.ProtectedData]::Unprotect($blob, $Entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
  $password = $Utf8.GetString($bytes)
  [Array]::Clear($bytes, 0, $bytes.Length)
  return $password
}

# ---------------------------------------------------------------------------------------------
# E-mail de teste: só para a caixa que o login prova, marcado como teste
# ---------------------------------------------------------------------------------------------

function Get-SelfAddress([string]$user, [string]$from) {
  $login = $user.Trim().ToLowerInvariant()
  if ($login -match $EmailPattern) { return $login }
  return $from
}

function Get-TestMail([string]$user, [string]$fromRaw, [string]$message) {
  $from = $fromRaw.Trim().ToLowerInvariant()
  if ($from -notmatch $EmailPattern) { throw 'remetente' }
  $to = Get-SelfAddress $user $from
  $login = $user.Trim().ToLowerInvariant()
  if ($login -match $EmailPattern -and $login.Split('@')[1] -ne $from.Split('@')[1]) { throw 'remetente' }
  if ($message -notmatch '^[\x09\x0a\x0d\x20-\x7e]*$') { throw 'mensagem' }
  $lines = @($message -split '\r?\n')
  $header = $true
  $sawTo = $false; $sawFrom = $false; $sawMark = $false
  foreach ($line in $lines) {
    if ($line.Length -gt 998) { throw 'mensagem' }
    if (-not $header) { continue }
    if ($line -eq '') { $header = $false; continue }
    if ($line -match '^(?i)(bcc|cc|resent-[a-z-]+):') { throw 'mensagem' }
    if ($line -match '^(?i)to:\s*(.*)$') { $sawTo = $true; if ($Matches[1].Trim().ToLowerInvariant() -ne $to) { throw 'mensagem' } }
    if ($line -match '^(?i)from:') { $sawFrom = $true }
    if ($line -match '^(?i)x-prospector:\s*teste\s*$') { $sawMark = $true }
  }
  if ($header -or -not $sawTo -or -not $sawFrom -or -not $sawMark) { throw 'mensagem' }
  if (-not ($message.ToLowerInvariant().Contains('<' + $from + '>'))) { throw 'mensagem' }
  return @{ From = $from; To = $to; Lines = $lines }
}

# ---------------------------------------------------------------------------------------------
# Entrada
# ---------------------------------------------------------------------------------------------

function Invoke-Request($request) {
  $action = Get-Text $request 'action' 40
  if ($action -eq 'save-password') {
    $password = Get-Text $request 'password' 256
    if ($password.Length -eq 0) { return @{ ok = $false; error = 'bad_request' } }
    $setAt = Save-Secret $password (Get-Text $request 'bind' 800)
    return @{ ok = $true; setAt = $setAt }
  }
  if ($action -eq 'check') {
    $user = Get-Text $request 'username' 254
    $password = Read-Secret (Get-Text $request 'bind' 800)
    $smtp = 'not_tested'; $imap = 'not_tested'
    if ($null -ne $password) {
      try { $smtp = Invoke-Smtp (Get-Field $request 'smtp') $user $password $null } catch { $smtp = Get-Outcome $_ }
      try { $imap = Invoke-Imap (Get-Field $request 'imap') $user $password } catch { $imap = Get-Outcome $_ }
    }
    $dns = @{}
    $names = @(Get-Field $request 'dns')
    if ($names.Count -gt 12) { return @{ ok = $false; error = 'bad_request' } }
    foreach ($n in $names) { if ($null -ne $n) { $dns[[string]$n] = Get-Txt ([string]$n) } }
    return @{ ok = $true; smtp = $smtp; imap = $imap; dns = $dns }
  }
  if ($action -eq 'send-test') {
    $user = Get-Text $request 'username' 254
    $password = Read-Secret (Get-Text $request 'bind' 800)
    if ($null -eq $password) { return @{ ok = $false; error = 'password_missing' } }
    $mail = Get-TestMail $user (Get-Text $request 'from' 254) (Get-Text $request 'message' 2000000)
    $outcome = 'unreachable'
    try { $outcome = Invoke-Smtp (Get-Field $request 'smtp') $user $password $mail } catch { $outcome = Get-Outcome $_ }
    return @{ ok = ($outcome -eq 'sent'); outcome = $outcome; to = $mail.To }
  }
  return @{ ok = $false; error = 'bad_request' }
}

if ($SoFuncoes) { return }

$response = $null
try {
  $stdin = [Console]::OpenStandardInput()
  $memory = New-Object IO.MemoryStream
  $stdin.CopyTo($memory)
  $raw = [Text.Encoding]::ASCII.GetString($memory.ToArray()).Trim()
  $request = $Json.DeserializeObject($Utf8.GetString([Convert]::FromBase64String($raw)))
  $response = Invoke-Request $request
} catch {
  # Só o tipo do erro: a mensagem pode trazer texto do servidor.
  $response = @{ ok = $false; error = 'internal'; kind = $_.Exception.GetType().Name }
}
[Console]::Out.Write([Convert]::ToBase64String($Utf8.GetBytes($Json.Serialize($response))))
`;
