$ProjectRoot = Split-Path -Parent $PSScriptRoot
Push-Location $ProjectRoot
try {
  npm install
} finally {
  Pop-Location
}
