<#
  Worx Remote installer for Windows.
  Downloads the current official RustDesk installer, names it so that it comes pre-set to your own
  server, and runs it. Nothing is modified: it is the unaltered RustDesk app.

  Usage (PowerShell):   .\Install-WorxRemote.ps1 -Server remote.example.com -Key "YOUR_PUBLIC_KEY"
  The key is the text inside data\id_ed25519.pub on the server.
#>
param(
  [Parameter(Mandatory = $true)][string]$Server,
  [Parameter(Mandatory = $true)][string]$Key
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$rel = Invoke-RestMethod 'https://api.github.com/repos/rustdesk/rustdesk/releases/latest' -Headers @{ 'User-Agent' = 'worx-remote' }
$asset = $rel.assets | Where-Object { $_.name -match 'x86_64\.exe$' } | Select-Object -First 1
if (-not $asset) { throw 'Could not find the RustDesk Windows installer on GitHub.' }
$dir = Join-Path $env:TEMP 'worx-remote'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
# RustDesk reads the server and key from the installer's file name.
$file = Join-Path $dir ("rustdesk-host=$Server,key=$Key.exe")
Write-Host "Downloading $($asset.name) ..."
Invoke-WebRequest $asset.browser_download_url -OutFile $file
Write-Host 'Starting the installer ...'
Start-Process $file
