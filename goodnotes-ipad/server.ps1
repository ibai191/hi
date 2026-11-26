param(
  [int]$Port = 8080
)

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$FullRoot = [System.IO.Path]::GetFullPath($Root)

$MimeTypes = @{
  ".html" = "text/html; charset=utf-8"
  ".css"  = "text/css; charset=utf-8"
  ".js"   = "application/javascript; charset=utf-8"
  ".json" = "application/json; charset=utf-8"
  ".svg"  = "image/svg+xml"
  ".png"  = "image/png"
  ".jpg"  = "image/jpeg"
  ".jpeg" = "image/jpeg"
  ".ico"  = "image/x-icon"
  ".pdf"  = "application/pdf"
}

$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Any, $Port)
$listener.Start()

# Collect all active IPv4 addresses (prioritizing Wi-Fi / Ethernet 192.168 / 10 / 172)
$netIps = @()
try {
  $adapters = [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() |
    Where-Object { $_.OperationalStatus -eq 'Up' -and $_.NetworkInterfaceType -ne 'Loopback' }
  foreach ($nic in $adapters) {
    $props = $nic.GetIPProperties()
    foreach ($uni in $props.UnicastAddresses) {
      if ($uni.Address.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork) {
        $ip = $uni.Address.IPAddressToString
        if ($ip -notlike '127.*' -and $ip -notlike '169.254.*') {
          $netIps += [PSCustomObject]@{ Name = $nic.Name; Type = $nic.NetworkInterfaceType.ToString(); IP = $ip }
        }
      }
    }
  }
} catch {}

Write-Host ""
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host "  NoteStudio (GoodNotes-style iPad App) is LIVE on LAN!" -ForegroundColor Green
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host "  Local PC URL : http://localhost:$Port" -ForegroundColor White
foreach ($entry in $netIps) {
  Write-Host ("  {0,-14}: http://{1}:{2}" -f $entry.Name, $entry.IP, $Port) -ForegroundColor Yellow
}
Write-Host "  Listening on : 0.0.0.0:$Port (All Interfaces)" -ForegroundColor Gray
Write-Host "  Press Ctrl+C to stop the server." -ForegroundColor Gray
Write-Host ""

try {
  while ($true) {
    $client = $listener.AcceptTcpClient()
    $client.ReceiveTimeout = 3000
    $client.SendTimeout = 5000
    try {
      $stream = $client.GetStream()
      $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII, $false, 1024, $true)
      $requestLine = $reader.ReadLine()
      if ([string]::IsNullOrWhiteSpace($requestLine)) {
        $client.Close()
        continue
      }

      # Drain headers
      while ($true) {
        $headerLine = $reader.ReadLine()
        if ([string]::IsNullOrEmpty($headerLine)) { break }
      }

      $parts = $requestLine.Split(' ')
      $rawPath = if ($parts.Length -ge 2) { $parts[1] } else { "/" }
      $pathOnly = ($rawPath -split '\?')[0]
      $urlPath = [System.Uri]::UnescapeDataString($pathOnly)
      if ($urlPath -eq "/" -or [string]::IsNullOrWhiteSpace($urlPath)) {
        $urlPath = "/index.html"
      }

      $relPath = $urlPath.TrimStart("/").Replace("/", [System.IO.Path]::DirectorySeparatorChar)
      $filePath = Join-Path $FullRoot $relPath
      $fullFile = [System.IO.Path]::GetFullPath($filePath)

      if ($fullFile.StartsWith($FullRoot) -and (Test-Path $fullFile -PathType Leaf)) {
        $ext = [System.IO.Path]::GetExtension($fullFile).ToLowerInvariant()
        $contentType = if ($MimeTypes.ContainsKey($ext)) { $MimeTypes[$ext] } else { "application/octet-stream" }
        $body = [System.IO.File]::ReadAllBytes($fullFile)
        $headers = "HTTP/1.1 200 OK`r`nContent-Type: $contentType`r`nContent-Length: $($body.Length)`r`nCache-Control: no-cache`r`nConnection: close`r`n`r`n"
        $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($headers)
        $stream.Write($headerBytes, 0, $headerBytes.Length)
        $stream.Write($body, 0, $body.Length)
      } else {
        $body = [System.Text.Encoding]::UTF8.GetBytes("404 Not Found")
        $headers = "HTTP/1.1 404 Not Found`r`nContent-Type: text/plain; charset=utf-8`r`nContent-Length: $($body.Length)`r`nConnection: close`r`n`r`n"
        $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($headers)
        $stream.Write($headerBytes, 0, $headerBytes.Length)
        $stream.Write($body, 0, $body.Length)
      }
      $stream.Flush()
    } catch {
      # Ignore transient client disconnects
    } finally {
      $client.Close()
    }
  }
} finally {
  $listener.Stop()
}
