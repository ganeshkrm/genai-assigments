$ProjectRoot = Split-Path -Parent $PSScriptRoot
Push-Location $ProjectRoot
try {
  node "$PSScriptRoot\start.js"
} finally {
  Pop-Location
}
