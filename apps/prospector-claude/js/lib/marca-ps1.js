// Auxiliar das capturas da marca (A8): o script do Windows PowerShell 5.1 que o app grava e roda a
// cada captura (services/brand.js). No Prospector atual quem captura é o Chromium do Playwright no
// servidor; aqui não há servidor nem pacote para instalar, então este processo abre o Edge (ou o
// Chrome) já instalado, sem janela e com um perfil novo e vazio, e o dirige pelo protocolo DevTools.
// Cada pedido de rede da página passa por aqui antes de sair: endereço privado ou rede social é
// recusado (as mesmas proteções do leitor antigo).
// Regras do texto abaixo: nada de crase (o template do JavaScript terminaria) nem de "${".
export const MARCA_PS1_VERSION = 2;

export const MARCA_PS1 = String.raw`# Auxiliar das capturas da marca do Prospector (A8, ADR-0022). O app grava este arquivo a cada uso.
# Pedido: JSON em base64 pela entrada padrão. Resposta: JSON em base64 pela saída padrão.
# - robots: lê o robots.txt do site (até 3 redirecionamentos, cada um conferido).
# - capture: abre a página inicial no Edge ou no Chrome sem janela, com perfil novo e vazio (nada do
#   navegador do usuário), no computador (1280 px) e no celular (390 px); mede a página e grava as
#   imagens JPEG na pasta pedida. Cada pedido de rede é conferido aqui antes de sair: só http e https,
#   só nome que resolve para IP público e nunca as redes sociais da lista recebida.
#   Também confere o IP de cada resposta (nome que muda de endereço no meio da visita) e bloqueia
#   WebSocket, WebTransport e WebRTC, que não passam pela conferência dos pedidos.
# - cleanup: fecha o navegador de uma captura interrompida (só o processo com aquele perfil) e apaga
#   o perfil.
# - Nada de cookie, senha ou dado do usuário: o perfil é apagado no fim. A captura tem prazo próprio
#   (200 s), para o fechamento do navegador rodar mesmo se o app parar de esperar.
param([switch]$SoFuncoes)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2
Add-Type -AssemblyName System.Web.Extensions

$Json = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$Json.MaxJsonLength = 104857600
$Json.RecursionLimit = 256
$Utf8 = New-Object Text.UTF8Encoding($false)
$HostPattern = '^(?=.{1,253}$)([a-z0-9](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'
$ProfilePattern = '^prospector-marca-[0-9a-f]{32}$'
$CaptureSeconds = 200
$script:Deadline = [DateTime]::MaxValue
$script:TimedOut = $false
$script:PrivateHit = $false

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

# --- Endereços -------------------------------------------------------------------------------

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
    return (([int]$b[0] -band 0xe0) -eq 0x20)
  }
  return $false
}

$script:HostVerdict = @{}

# 'ok', 'private' (endereço interno ou nome que não resolve) ou 'restricted' (rede social).
function Get-HostVerdict([string]$name) {
  $clean = $name.Trim().ToLowerInvariant().TrimEnd('.')
  if ($script:HostVerdict.ContainsKey($clean)) { return $script:HostVerdict[$clean] }
  $verdict = 'ok'
  foreach ($r in $script:Restricted) {
    if ($clean -eq $r -or $clean.EndsWith('.' + $r)) { $verdict = 'restricted' }
  }
  if ($verdict -eq 'ok') {
    if ($clean -notmatch $HostPattern) { $verdict = 'private' }
    else {
      try {
        $all = @([Net.Dns]::GetHostAddresses($clean))
        if ($all.Count -eq 0) { $verdict = 'private' }
        foreach ($ip in $all) { if (-not (Test-PublicIp $ip)) { $verdict = 'private' } }
      } catch { $verdict = 'private' }
    }
  }
  $script:HostVerdict[$clean] = $verdict
  return $verdict
}

# Endereço da página: http ou https, porta padrão, sem usuário e senha, nome (não IP).
function Get-UrlVerdict([string]$raw) {
  $uri = $null
  if (-not [Uri]::TryCreate($raw, [UriKind]::Absolute, [ref]$uri)) { return 'private' }
  if ($uri.Scheme -ne 'http' -and $uri.Scheme -ne 'https') { return 'private' }
  if ($uri.UserInfo) { return 'private' }
  if (-not $uri.IsDefaultPort) { return 'private' }
  if ($uri.HostNameType -ne [UriHostNameType]::Dns) { return 'private' }
  return (Get-HostVerdict $uri.DnsSafeHost)
}

# --- robots.txt ------------------------------------------------------------------------------

function Read-Limited($stream, [int]$max) {
  $memory = New-Object IO.MemoryStream
  $buffer = New-Object byte[] 16384
  while ($true) {
    $n = $stream.Read($buffer, 0, $buffer.Length)
    if ($n -le 0) { break }
    $memory.Write($buffer, 0, $n)
    if ($memory.Length -gt $max) { return $null }
  }
  return $memory.ToArray()
}

function Get-Robots([string]$pageUrl) {
  $uri = [Uri]$pageUrl
  $next = $uri.Scheme + '://' + $uri.Host + '/robots.txt'
  for ($hop = 0; $hop -le 3; $hop++) {
    if ((Get-UrlVerdict $next) -ne 'ok') { return @{ ok = $true; outcome = 'unreachable' } }
    $request = [Net.HttpWebRequest]::Create($next)
    $request.AllowAutoRedirect = $false
    $request.Timeout = 6000
    $request.ReadWriteTimeout = 6000
    $request.UserAgent = 'Mozilla/5.0 (compatible; Prospector/1.0; +robots)'
    $request.Accept = 'text/plain,*/*;q=0.1'
    $response = $null
    try {
      try { $response = $request.GetResponse() }
      catch [Net.WebException] {
        if ($null -eq $_.Exception.Response) { return @{ ok = $true; outcome = 'unreachable' } }
        $response = $_.Exception.Response
      }
      $status = [int]$response.StatusCode
      if ($status -ge 300 -and $status -lt 400) {
        $location = $response.Headers['Location']
        if (-not $location) { return @{ ok = $true; outcome = 'unreachable' } }
        $next = (New-Object Uri((New-Object Uri($next)), $location)).AbsoluteUri
        continue
      }
      if ($status -ge 200 -and $status -lt 300) {
        $bytes = Read-Limited ($response.GetResponseStream()) 524288
        if ($null -eq $bytes) { return @{ ok = $true; outcome = 'too_large' } }
        return @{ ok = $true; outcome = 'found'; status = $status; text = $Utf8.GetString($bytes) }
      }
      return @{ ok = $true; outcome = 'status'; status = $status }
    } finally {
      if ($null -ne $response) { $response.Close() }
    }
  }
  return @{ ok = $true; outcome = 'unreachable' }
}

# --- Navegador -------------------------------------------------------------------------------

function Find-Browser {
  $candidates = @(
    (Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'Google\Chrome\Application\chrome.exe'),
    (Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Google\Chrome\Application\chrome.exe'),
    (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Google\Chrome\Application\chrome.exe')
  )
  foreach ($c in $candidates) { if (Test-Path -LiteralPath $c) { return $c } }
  return $null
}

$script:Ws = $null
$script:NextId = 0
$script:RecvTask = $null
$script:RecvBuf = New-Object byte[] 1048576
$script:RecvSeg = New-Object 'System.ArraySegment[byte]' -ArgumentList @(, $script:RecvBuf)
$script:Acc = New-Object IO.MemoryStream
$script:Session = $null
$script:State = $null

function Send-Cdp([string]$method, $params, [string]$session) {
  $script:NextId++
  $message = @{ id = $script:NextId; method = $method; params = $params }
  if ($session) { $message.sessionId = $session }
  $bytes = $Utf8.GetBytes($Json.Serialize($message))
  $segment = New-Object 'System.ArraySegment[byte]' -ArgumentList @(, $bytes)
  $script:Ws.SendAsync($segment, [Net.WebSockets.WebSocketMessageType]::Text, $true, [Threading.CancellationToken]::None).Wait()
  return $script:NextId
}

# Uma mensagem inteira do navegador, ou $null se o prazo acabar (a leitura pendente continua).
function Receive-Cdp([int]$ms) {
  $deadline = [DateTime]::UtcNow.AddMilliseconds($ms)
  if ($deadline -gt $script:Deadline) { $deadline = $script:Deadline }
  if ([DateTime]::UtcNow -ge $script:Deadline) { $script:TimedOut = $true; throw 'prazo' }
  while ($true) {
    if ($null -eq $script:RecvTask) {
      $script:RecvTask = $script:Ws.ReceiveAsync($script:RecvSeg, [Threading.CancellationToken]::None)
    }
    $left = [int]($deadline - [DateTime]::UtcNow).TotalMilliseconds
    if ($left -le 0) { return $null }
    if (-not $script:RecvTask.Wait($left)) { return $null }
    $result = $script:RecvTask.Result
    $script:RecvTask = $null
    if ($result.MessageType -eq [Net.WebSockets.WebSocketMessageType]::Close) { throw 'navegador' }
    $script:Acc.Write($script:RecvBuf, 0, $result.Count)
    if ($result.EndOfMessage) {
      $text = $Utf8.GetString($script:Acc.ToArray())
      $script:Acc.SetLength(0)
      return $Json.DeserializeObject($text)
    }
  }
}

function Lower-Headers($headers) {
  $out = @{}
  if ($headers -is [Collections.IDictionary]) {
    foreach ($k in $headers.Keys) { $out[([string]$k).ToLowerInvariant()] = [string]$headers[$k] }
  }
  return $out
}

# Eventos: cada pedido de rede é conferido aqui; o resto alimenta o estado da captura.
function Use-Event($message) {
  $method = [string](Get-Field $message 'method')
  $p = Get-Field $message 'params'
  $s = $script:State
  if ($method -eq 'Fetch.requestPaused') {
    $requestId = [string](Get-Field $p 'requestId')
    $request = Get-Field $p 'request'
    $url = [string](Get-Field $request 'url')
    $kind = [string](Get-Field $p 'resourceType')
    $mainDocument = ($kind -eq 'Document' -and (Get-Field $p 'frameId') -eq $s.frameId)
    $local = ($url -match '^(data|blob):')
    $verdict = 'ok'
    if (-not $local) { $verdict = Get-UrlVerdict $url }
    # Como no app antigo: só leitura (GET), nenhuma outra navegação depois da página e cota de pedidos e bytes.
    if ($verdict -eq 'ok' -and [string](Get-Field $request 'method') -ne 'GET') { $verdict = 'method' }
    if ($verdict -eq 'ok' -and $mainDocument -and $s.served -and -not (Get-Field $p 'redirectedRequestId')) { $verdict = 'navigation' }
    if ($verdict -eq 'ok' -and $kind -eq 'Media') { $verdict = 'skipped' }
    if ($verdict -eq 'ok' -and -not $local -and -not $mainDocument -and ($s.requests -ge 150 -or $s.bytes -ge 20971520)) { $verdict = 'quota' }
    $session = [string](Get-Field $message 'sessionId')
    # Cada endereço do documento principal (com os redirecionamentos): o app confere o robots.txt de todos.
    if ($verdict -eq 'ok' -and $mainDocument -and $s.chain.Count -lt 10) { $s.chain += $url }
    if ($verdict -eq 'ok') {
      if (-not $local) { $s.requests++ }
      [void](Send-Cdp 'Fetch.continueRequest' @{ requestId = $requestId } $session)
    } else {
      [void](Send-Cdp 'Fetch.failRequest' @{ requestId = $requestId; errorReason = 'BlockedByClient' } $session)
      if ($verdict -eq 'private') { $s.blockedPrivate++ }
      if ($verdict -eq 'restricted') { $s.blockedRestricted++ }
      if ($verdict -ne 'private' -and $verdict -ne 'restricted') { $s.blockedOther++ }
      if ($mainDocument -and $verdict -ne 'navigation') { $s.documentBlocked = $verdict }
    }
    return
  }
  if ($method -eq 'Network.responseReceived') {
    $response = Get-Field $p 'response'
    # O navegador resolve o nome de novo: se a resposta veio de endereço interno, a captura inteira cai.
    $remote = [string](Get-Field $response 'remoteIPAddress')
    if ($remote) {
      $ip = $null
      if ([Net.IPAddress]::TryParse($remote.Trim('[', ']'), [ref]$ip) -and -not (Test-PublicIp $ip)) { $script:PrivateHit = $true }
    }
    if ([string](Get-Field $p 'type') -eq 'Document' -and (Get-Field $p 'frameId') -eq $s.frameId) {
      $s.status = [int](Get-Field $response 'status')
      $s.mime = [string](Get-Field $response 'mimeType')
      $s.finalUrl = [string](Get-Field $response 'url')
      $headers = Lower-Headers (Get-Field $response 'headers')
      $s.robotsHeader = [string]$headers['x-robots-tag']
      $s.tdmHeader = [string]$headers['tdm-reservation']
      if ($s.status -lt 300 -or $s.status -ge 400) { $s.served = $true }
    }
    return
  }
  if ($method -eq 'Network.loadingFinished') {
    $s.bytes += [double](Get-Field $p 'encodedDataLength')
    return
  }
  if ($method -eq 'Page.loadEventFired') { $s.loaded = $true; return }
  # WebSocket aberto pela página (devia estar bloqueado): conta como pedido recusado.
  if ($method -eq 'Network.webSocketCreated') { $s.blockedOther++; return }
  # Janela nova aberta pela página (fora da nossa interceptação): fecha na hora.
  if ($method -eq 'Target.targetCreated') {
    $info = Get-Field $p 'targetInfo'
    $id = [string](Get-Field $info 'targetId')
    if ([string](Get-Field $info 'type') -eq 'page' -and $id -and $id -ne $script:FrameId) {
      [void](Send-Cdp 'Target.closeTarget' @{ targetId = $id } $null)
    }
    return
  }
  if ($method -eq 'Page.javascriptDialogOpening') {
    [void](Send-Cdp 'Page.handleJavaScriptDialog' @{ accept = $false } $script:Session)
    return
  }
}

function Invoke-Cdp([string]$method, $params, [int]$ms) {
  $id = Send-Cdp $method $params $script:Session
  $deadline = [DateTime]::UtcNow.AddMilliseconds($ms)
  while ($true) {
    $left = [int]($deadline - [DateTime]::UtcNow).TotalMilliseconds
    if ($left -le 0) { throw 'prazo' }
    $message = Receive-Cdp $left
    if ($null -eq $message) { throw 'prazo' }
    if ((Get-Field $message 'id') -eq $id) {
      $err = Get-Field $message 'error'
      if ($null -ne $err) { throw ('cdp: ' + [string](Get-Field $err 'message')) }
      return (Get-Field $message 'result')
    }
    if ($null -ne (Get-Field $message 'method')) { Use-Event $message }
  }
}

# Atende os eventos por um tempo (página carregando, imagens chegando).
function Wait-Events([int]$ms, [switch]$UntilLoaded) {
  $deadline = [DateTime]::UtcNow.AddMilliseconds($ms)
  while ($true) {
    if ($UntilLoaded -and $script:State.loaded) { return $true }
    $left = [int]($deadline - [DateTime]::UtcNow).TotalMilliseconds
    if ($left -le 0) { return $false }
    $message = Receive-Cdp $left
    if ($null -ne $message -and $null -ne (Get-Field $message 'method')) { Use-Event $message }
  }
}

# Antes de qualquer script da página: sem janela nova, sem WebSocket, WebTransport, WebRTC nem
# service worker (essas conexões não passariam pela conferência dos pedidos).
$InitScript = '(function () { try { window.open = function () { return null; }; } catch (e) {} ["WebSocket", "WebTransport", "RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel"].forEach(function (k) { try { Object.defineProperty(window, k, { value: undefined, configurable: false, writable: false }); } catch (e) {} }); try { Object.defineProperty(Navigator.prototype, "serviceWorker", { get: function () { return undefined; }, configurable: false }); } catch (e) {} })();'

$PageFacts = '(function () { var metas = Array.prototype.slice.call(document.querySelectorAll("meta[name]")); var wanted = /^(robots|prospector|tdm-reservation)$/i; return { title: document.title || "", text: (document.body ? document.body.innerText : "").slice(0, 1500), href: location.href, metas: metas.filter(function (m) { return wanted.test(m.getAttribute("name") || ""); }).slice(0, 10).map(function (m) { return [String(m.getAttribute("name")).toLowerCase(), String(m.getAttribute("content") || "").slice(0, 300)]; }) }; })()'

function Get-Value([string]$expression) {
  $result = Invoke-Cdp 'Runtime.evaluate' @{ expression = $expression; returnByValue = $true; awaitPromise = $false } 20000
  if ($null -ne (Get-Field $result 'exceptionDetails')) { return $null }
  return (Get-Field (Get-Field $result 'result') 'value')
}

function Save-Shot([string]$path, [int]$y, [int]$width, [int]$height, [int]$quality) {
  $clip = @{ x = 0; y = $y; width = $width; height = $height; scale = 1 }
  $shot = Invoke-Cdp 'Page.captureScreenshot' @{ format = 'jpeg'; quality = $quality; clip = $clip; captureBeyondViewport = $true } 30000
  $bytes = [Convert]::FromBase64String([string](Get-Field $shot 'data'))
  [IO.File]::WriteAllBytes($path, $bytes)
  $sha = [Security.Cryptography.SHA256]::Create()
  $hash = ([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-', '').ToLowerInvariant()
  return @{ file = [IO.Path]::GetFileName($path); width = $width; height = $height; bytes = $bytes.Length; sha256 = $hash }
}

# Uma janela (computador ou celular): carrega, mede e fotografa.
function Invoke-View([string]$url, [string]$view, $request) {
  $mobile = ($view -eq 'mobile')
  $width = 1280; $height = 800; $maxHeight = [int](Get-Field $request 'desktopMaxHeight')
  if ($mobile) { $width = 390; $height = 844; $maxHeight = [int](Get-Field $request 'mobileMaxHeight') }
  $quality = [int](Get-Field $request 'quality')
  $script:State = @{ frameId = $script:FrameId; loaded = $false; status = 0; mime = ''; finalUrl = ''; robotsHeader = ''; tdmHeader = ''; bytes = 0.0; requests = 0; served = $false; blockedPrivate = 0; blockedRestricted = 0; blockedOther = 0; documentBlocked = ''; chain = @() }
  [void](Invoke-Cdp 'Emulation.setDeviceMetricsOverride' @{ width = $width; height = $height; deviceScaleFactor = 1; mobile = $mobile } 10000)
  [void](Invoke-Cdp 'Emulation.setTouchEmulationEnabled' @{ enabled = $mobile; maxTouchPoints = 5 } 10000)
  $agent = $script:DesktopAgent
  if ($mobile) { $agent = $script:MobileAgent }
  [void](Invoke-Cdp 'Emulation.setUserAgentOverride' @{ userAgent = $agent } 10000)
  $nav = Invoke-Cdp 'Page.navigate' @{ url = $url } 30000
  $navError = [string](Get-Field $nav 'errorText')
  if ($script:State.documentBlocked) { return @{ failure = 'blocked_' + $script:State.documentBlocked } }
  if ($navError) { return @{ failure = 'unavailable' } }
  if (-not (Wait-Events 25000 -UntilLoaded)) { $script:State.slow = $true }
  [void](Wait-Events 1500)
  if ($script:State.documentBlocked) { return @{ failure = 'blocked_' + $script:State.documentBlocked } }
  $facts = Get-Value $PageFacts
  $metrics = Get-Value ([string](Get-Field $request 'metricsScript'))
  # Rolar até o fim das primeiras telas e voltar carrega imagens que só aparecem na rolagem.
  [void](Get-Value ('window.scrollTo(0, ' + $maxHeight + '); 0'))
  [void](Wait-Events 700)
  [void](Get-Value 'window.scrollTo(0, 0); 0')
  [void](Wait-Events 500)
  $layout = Invoke-Cdp 'Page.getLayoutMetrics' @{} 10000
  $content = Get-Field $layout 'cssContentSize'
  $pageHeight = [int][Math]::Ceiling([double](Get-Field $content 'height'))
  if ($pageHeight -lt 1) { $pageHeight = $height }
  $first = [Math]::Min($pageHeight, $maxHeight)
  $prefix = Join-Path $script:OutDir ($script:Prefix + '-' + $view)
  $parts = @()
  $parts += (Save-Shot ($prefix + '.jpg') 0 $width $first $quality) + @{ part = $view }
  # Rodapé (só no computador): o fim da página, quando ele não está nas primeiras telas.
  $footerMax = [int](Get-Field $request 'footerMaxHeight')
  if (-not $mobile -and $footerMax -gt 0 -and $pageHeight -gt ($first + 200) -and $pageHeight -le 60000) {
    [void](Get-Value ('window.scrollTo(0, ' + $pageHeight + '); 0'))
    [void](Wait-Events 900)
    $layout = Invoke-Cdp 'Page.getLayoutMetrics' @{} 10000
    $pageHeight = [int][Math]::Ceiling([double](Get-Field (Get-Field $layout 'cssContentSize') 'height'))
    $footer = [Math]::Min($footerMax, $pageHeight - $first)
    if ($footer -ge 200) {
      $parts += (Save-Shot ($prefix + '-rodape.jpg') ($pageHeight - $footer) $width $footer $quality) + @{ part = $view + '-footer' }
    }
    [void](Get-Value 'window.scrollTo(0, 0); 0')
  }
  $s = $script:State
  return @{
    status = $s.status; mime = $s.mime; finalUrl = $s.finalUrl; chain = @($s.chain); robotsHeader = $s.robotsHeader; tdmHeader = $s.tdmHeader
    transferredBytes = [long]$s.bytes; blockedPrivate = $s.blockedPrivate; blockedRestricted = $s.blockedRestricted; blockedOther = $s.blockedOther; requests = $s.requests
    slow = [bool]($s.ContainsKey('slow')); facts = $facts; metrics = $metrics; parts = $parts; pageHeight = $pageHeight
  }
}

function Invoke-Capture($request) {
  $url = Get-Text $request 'url' 2048
  if ((Get-UrlVerdict $url) -ne 'ok') { return @{ ok = $true; failure = 'blocked_' + (Get-UrlVerdict $url) } }
  $script:OutDir = Get-Text $request 'outDir' 400
  $script:Prefix = Get-Text $request 'prefix' 80
  if ($script:Prefix -notmatch '^[a-zA-Z0-9-]{1,80}$') { return @{ ok = $false; error = 'bad_request' } }
  # O nome do perfil vem do app, que o usa para fechar o navegador se esta captura for interrompida.
  $profileName = Get-Text $request 'profile' 80
  if ($profileName -cnotmatch $ProfilePattern) { return @{ ok = $false; error = 'bad_request' } }
  if (-not [IO.Path]::IsPathRooted($script:OutDir) -or $script:OutDir.Contains('..')) { return @{ ok = $false; error = 'bad_request' } }
  [void][IO.Directory]::CreateDirectory($script:OutDir)
  $browser = Find-Browser
  if ($null -eq $browser) { return @{ ok = $true; failure = 'browser_missing' } }

  # Perfis que sobraram de captura interrompida (app fechado no meio) saem depois de 2 horas.
  try {
    foreach ($old in @(Get-ChildItem -LiteralPath ([IO.Path]::GetTempPath()) -Directory -Filter 'prospector-marca-*' -ErrorAction SilentlyContinue)) {
      if ($old.LastWriteTimeUtc -lt [DateTime]::UtcNow.AddHours(-2)) { try { [IO.Directory]::Delete($old.FullName, $true) } catch { } }
    }
  } catch { }
  $profileDir = Join-Path ([IO.Path]::GetTempPath()) $profileName
  [void][IO.Directory]::CreateDirectory($profileDir)
  $script:Deadline = [DateTime]::UtcNow.AddSeconds($CaptureSeconds)
  $script:TimedOut = $false
  $script:PrivateHit = $false
  $flags = @(
    '--headless=new', '--remote-debugging-port=0', ('--user-data-dir="' + $profileDir + '"'),
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
    '--disable-background-networking', '--disable-component-update', '--disable-default-apps',
    '--disable-site-isolation-trials', '--disable-features=IsolateOrigins,site-per-process,msEdgeSidebarV2,Translate',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--mute-audio', '--hide-scrollbars', '--no-pings', '--window-size=1280,800', 'about:blank'
  )
  $info = New-Object Diagnostics.ProcessStartInfo
  $info.FileName = $browser
  $info.Arguments = ($flags -join ' ')
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $process = [Diagnostics.Process]::Start($info)
  try {
    $portFile = Join-Path $profileDir 'DevToolsActivePort'
    $deadline = [DateTime]::UtcNow.AddSeconds(20)
    $lines = $null
    while ([DateTime]::UtcNow -lt $deadline) {
      if (Test-Path -LiteralPath $portFile) {
        try { $lines = @([IO.File]::ReadAllLines($portFile)) } catch { $lines = $null }
        if ($null -ne $lines -and $lines.Count -ge 2) { break }
      }
      if ($process.HasExited) { break }
      Start-Sleep -Milliseconds 150
    }
    if ($null -eq $lines -or $lines.Count -lt 2) { return @{ ok = $true; failure = 'browser_failed' } }
    $script:Ws = New-Object Net.WebSockets.ClientWebSocket
    $wsUrl = 'ws://127.0.0.1:' + $lines[0].Trim() + $lines[1].Trim()
    if (-not $script:Ws.ConnectAsync([Uri]$wsUrl, [Threading.CancellationToken]::None).Wait(10000)) { return @{ ok = $true; failure = 'browser_failed' } }

    $script:Session = $null
    $version = Invoke-Cdp 'Browser.getVersion' @{} 10000
    $agent = [string](Get-Field $version 'userAgent')
    # O nome Prospector vai junto, como no robots.txt: o site sabe quem está visitando.
    $script:DesktopAgent = $agent + ' Prospector/1.0'
    $script:MobileAgent = (($agent -replace '\(Windows NT [^)]*\)', '(Linux; Android 10; K)') -replace ' Safari/', ' Mobile Safari/') + ' Prospector/1.0'
    [void](Invoke-Cdp 'Browser.setDownloadBehavior' @{ behavior = 'deny' } 10000)
    $target = Invoke-Cdp 'Target.createTarget' @{ url = 'about:blank' } 15000
    $script:FrameId = [string](Get-Field $target 'targetId')
    $script:State = @{ frameId = $script:FrameId; loaded = $false; documentBlocked = ''; blockedPrivate = 0; blockedRestricted = 0; blockedOther = 0; bytes = 0.0; requests = 0; served = $false; chain = @() }
    [void](Invoke-Cdp 'Target.setDiscoverTargets' @{ discover = $true } 10000)
    $attached = Invoke-Cdp 'Target.attachToTarget' @{ targetId = $script:FrameId; flatten = $true } 15000
    $script:Session = [string](Get-Field $attached 'sessionId')
    # Workers e quadros em outro processo ficam parados (nunca rodam): a rede deles escaparia da conferência.
    [void](Invoke-Cdp 'Target.setAutoAttach' @{ autoAttach = $true; waitForDebuggerOnStart = $true; flatten = $true } 10000)
    [void](Invoke-Cdp 'Page.addScriptToEvaluateOnNewDocument' @{ source = $InitScript } 10000)
    [void](Invoke-Cdp 'Page.enable' @{} 10000)
    [void](Invoke-Cdp 'Network.enable' @{} 10000)
    [void](Invoke-Cdp 'Network.setBypassServiceWorker' @{ bypass = $true } 10000)
    # WebSocket não passa pelo Fetch: bloqueado na rede e, no script acima, na própria página.
    try { [void](Invoke-Cdp 'Network.setBlockedURLs' @{ urls = @('ws://*', 'wss://*') } 10000) }
    catch { [void](Invoke-Cdp 'Network.setBlockedURLs' @{ urlPatterns = @(@{ urlPattern = 'ws://*'; block = $true }, @{ urlPattern = 'wss://*'; block = $true }) } 10000) }
    [void](Invoke-Cdp 'Network.setCacheDisabled' @{ cacheDisabled = $false } 10000)
    [void](Invoke-Cdp 'Fetch.enable' @{ patterns = @(@{ urlPattern = '*'; requestStage = 'Request' }) } 10000)
    # Tema claro fixo, como o navegador de captura do app antigo: o tema do Windows não muda a foto.
    [void](Invoke-Cdp 'Emulation.setEmulatedMedia' @{ media = ''; features = @(@{ name = 'prefers-color-scheme'; value = 'light' }) } 10000)

    $views = @{}
    foreach ($view in @('desktop', 'mobile')) {
      try { $views[$view] = Invoke-View $url $view $request } catch { $views[$view] = @{ failure = 'unavailable' } }
      if ($script:PrivateHit) { return @{ ok = $true; failure = 'blocked_private' } }
      if ($script:TimedOut) { $views[$view] = @{ failure = 'helper_timeout' } }
      $failure = Get-Field $views[$view] 'failure'
      if ($failure -and $view -eq 'desktop') { return @{ ok = $true; failure = $failure } }
    }
    return @{ ok = $true; browser = [IO.Path]::GetFileNameWithoutExtension($browser); views = $views }
  } finally {
    $script:Deadline = [DateTime]::MaxValue
    try { if ($null -ne $script:Ws -and $script:Ws.State -eq [Net.WebSockets.WebSocketState]::Open) { $script:Session = $null; [void](Send-Cdp 'Browser.close' @{} $null) } } catch { }
    if (-not $process.WaitForExit(5000)) { try { $process.Kill() } catch { } ; [void]$process.WaitForExit(5000) }
    Stop-ProfileBrowser $profileDir
    Remove-Profile $profileDir
  }
}

# Processos do navegador abertos com este perfil (e só eles): os filhos que sobrarem do principal.
function Stop-ProfileBrowser([string]$profileDir) {
  $needle = '--user-data-dir="' + $profileDir + '"'
  try {
    foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name = 'msedge.exe' OR Name = 'chrome.exe'" -ErrorAction Stop)) {
      $line = [string]$p.CommandLine
      if ($line -and $line.IndexOf($needle, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
        try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop } catch { }
      }
    }
  } catch { }
}

function Remove-Profile([string]$profileDir) {
  for ($i = 0; $i -lt 10; $i++) {
    try { if (Test-Path -LiteralPath $profileDir) { [IO.Directory]::Delete($profileDir, $true) }; break } catch { Start-Sleep -Milliseconds 400 }
  }
}

# Captura interrompida pelo app (cancelada ou passou do prazo): fecha o navegador dela e apaga o perfil.
function Invoke-Cleanup($request) {
  $profileName = Get-Text $request 'profile' 80
  if ($profileName -cnotmatch $ProfilePattern) { return @{ ok = $false; error = 'bad_request' } }
  $profileDir = Join-Path ([IO.Path]::GetTempPath()) $profileName
  Stop-ProfileBrowser $profileDir
  Start-Sleep -Milliseconds 500
  Remove-Profile $profileDir
  return @{ ok = $true; removed = (-not (Test-Path -LiteralPath $profileDir)) }
}

function Invoke-Request($request) {
  $action = Get-Text $request 'action' 40
  $script:Restricted = @()
  foreach ($r in @(Get-Field $request 'restricted')) { if ($null -ne $r) { $script:Restricted += ([string]$r).ToLowerInvariant() } }
  if ($action -eq 'robots') { return (Get-Robots (Get-Text $request 'url' 2048)) }
  if ($action -eq 'capture') { return (Invoke-Capture $request) }
  if ($action -eq 'cleanup') { return (Invoke-Cleanup $request) }
  return @{ ok = $false; error = 'bad_request' }
}

if ($SoFuncoes) { return }

$response = $null
try {
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]'Tls13' } catch { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 }
  $stdin = [Console]::OpenStandardInput()
  $memory = New-Object IO.MemoryStream
  $stdin.CopyTo($memory)
  $raw = [Text.Encoding]::ASCII.GetString($memory.ToArray()).Trim()
  $request = $Json.DeserializeObject($Utf8.GetString([Convert]::FromBase64String($raw)))
  $response = Invoke-Request $request
} catch {
  $response = @{ ok = $false; error = 'internal'; kind = $_.Exception.GetType().Name; where = [string]$_.InvocationInfo.ScriptLineNumber }
}
[Console]::Out.Write([Convert]::ToBase64String($Utf8.GetBytes($Json.Serialize($response))))
`;
