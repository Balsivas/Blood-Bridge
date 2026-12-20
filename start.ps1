$ErrorActionPreference = 'Stop'
if (-not (Test-Path -Path 'data')) { New-Item -ItemType Directory -Path 'data' | Out-Null }
Write-Host 'Starting Blood Bridge on http://localhost:3000 ...'
node backend/server.js
