$ProjectRoot = Split-Path -Parent $PSScriptRoot
Push-Location $ProjectRoot
try {
  node "$PSScriptRoot\stop.js"
} finally {
  Pop-Location
}
