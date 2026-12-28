# install.ps1 - Automated Setup for Aseprite MCP Server on Windows
[CmdletBinding()]
param(
    [switch]$SkipTests,
    [switch]$InstallLuaToAseprite
)

$ErrorActionPreference = "Stop"

Write-Host "========================================================" -ForegroundColor Cyan
Write-Host "   Aseprite MCP Server - Automated Installer (Windows)   " -ForegroundColor Cyan
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host ""

# 1. Check Node.js
Write-Host "[1/5] Checking Node.js environment..." -ForegroundColor Yellow
try {
    $nodeVersion = node -v
    Write-Host "      Found Node.js: $nodeVersion" -ForegroundColor Green
    $major = [int]($nodeVersion -replace '^v([0-9]+)\..*$', '$1')
    if ($major -lt 18) {
        Write-Error "Node.js 18.0.0 or newer is required. Found $nodeVersion."
        exit 1
    }
} catch {
    Write-Error "Node.js is not installed or not in PATH. Please install Node.js >= 18 from https://nodejs.org/."
    exit 1
}

# 2. Check npm
Write-Host "[2/5] Checking npm package manager..." -ForegroundColor Yellow
try {
    $npmVersion = npm -v
    Write-Host "      Found npm: v$npmVersion" -ForegroundColor Green
} catch {
    Write-Error "npm is not installed or not in PATH."
    exit 1
}

# 3. Install Dependencies
Write-Host "[3/5] Installing npm dependencies..." -ForegroundColor Yellow
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $scriptDir

$lockFile = Join-Path $scriptDir "package-lock.json"
if (Test-Path -LiteralPath $lockFile) {
    npm ci --ignore-scripts --no-audit --no-fund
} else {
    npm install --ignore-scripts --no-audit --no-fund
}
if ($LASTEXITCODE -ne 0) {
    Write-Error "Dependency installation failed."
    exit $LASTEXITCODE
}
Write-Host "      Dependencies installed successfully." -ForegroundColor Green

# 4. Compile TypeScript project
Write-Host "[4/5] Compiling TypeScript project..." -ForegroundColor Yellow
npm run build
if ($LASTEXITCODE -ne 0) {
    Write-Error "TypeScript compilation failed."
    exit $LASTEXITCODE
}
Write-Host "      Build completed successfully (dist/ generated)." -ForegroundColor Green

# Verify that the packaged server artifact and Lua bridge use the same protocol.
# dist/ is used intentionally because src/ is not part of the published npm package.
$protocolArtifactPath = Join-Path $scriptDir "dist\bridge\protocol.js"
$protocolSource = Get-Content -LiteralPath $protocolArtifactPath -Raw
$luaSourcePath = Join-Path $scriptDir "lua\aseprite-bridge.lua"
$luaBridgeSource = Get-Content -LiteralPath $luaSourcePath -Raw
$serverProtocolMatch = [regex]::Match($protocolSource, 'BRIDGE_PROTOCOL_VERSION\s*=\s*["''](?<version>[^"'']+)["'']')
$luaProtocolMatch = [regex]::Match($luaBridgeSource, 'BRIDGE_PROTOCOL_VERSION\s*=\s*["''](?<version>[^"'']+)["'']')
if (-not $serverProtocolMatch.Success -or -not $luaProtocolMatch.Success) {
    Write-Error "Could not determine the bridge protocol version from the compiled server and Lua bridge."
    exit 1
}
if ($serverProtocolMatch.Groups['version'].Value -ne $luaProtocolMatch.Groups['version'].Value) {
    Write-Error "Bridge protocol mismatch: server=$($serverProtocolMatch.Groups['version'].Value), lua=$($luaProtocolMatch.Groups['version'].Value)."
    exit 1
}
Write-Host "      Bridge protocol verified: v$($serverProtocolMatch.Groups['version'].Value)." -ForegroundColor Green

# Create the access token that Aseprite and the server share. It is never printed.
npm run --silent setup:token
if ($LASTEXITCODE -ne 0) {
    Write-Error "Could not create the access token."
    exit $LASTEXITCODE
}
Write-Host "      Access token ready in your user folder (.aseprite-mcp)." -ForegroundColor Green

# 5. Run Automated Tests
if (-not $SkipTests) {
    Write-Host "[5/5] Running automated verification test suite..." -ForegroundColor Yellow
    npm test
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Test suite reported failures."
        exit $LASTEXITCODE
    }
    Write-Host "      All automated tests passed successfully!" -ForegroundColor Green
} else {
    Write-Host "[5/5] Skipping test suite as requested." -ForegroundColor Gray
}

# Install the extension. It is the only copy of the bridge, so an update never leaves an old one running.
$appData = [Environment]::GetFolderPath([Environment+SpecialFolder]::ApplicationData)
$asepriteBaseDir = Join-Path $appData "Aseprite"
$extensionDir = Join-Path $asepriteBaseDir "extensions\aseprite-mcp-bridge"
$package = Join-Path $scriptDir "dist\aseprite-mcp-bridge.aseprite-extension"

Write-Host ""
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host "   Aseprite Extension                                    " -ForegroundColor Cyan
Write-Host "========================================================" -ForegroundColor Cyan

if (-not ($InstallLuaToAseprite -or (Test-Path -LiteralPath $asepriteBaseDir))) {
    Write-Host "Notice: Aseprite directory not found at $asepriteBaseDir." -ForegroundColor Gray
    Write-Host "In Aseprite, use Edit > Preferences > Extensions > Add Extension with this file:" -ForegroundColor Yellow
    Write-Host "  $package" -ForegroundColor White
    Write-Host "(Or re-run installer with -InstallLuaToAseprite to force create the directory)." -ForegroundColor Gray
    exit 0
}

npm run --silent package:extension | Out-Null
if ($LASTEXITCODE -ne 0) {
    Write-Error "Could not package the extension."
    exit $LASTEXITCODE
}
if (Test-Path -LiteralPath $extensionDir) { Remove-Item -LiteralPath $extensionDir -Recurse -Force }
New-Item -ItemType Directory -Path $extensionDir -Force | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::ExtractToDirectory($package, $extensionDir)
# Aseprite removes an extension by this list of its files.
$installed = @(Get-ChildItem -LiteralPath $extensionDir -Recurse -File | ForEach-Object { $_.FullName.Substring($extensionDir.Length + 1).Replace('\', '/') })
$info = ConvertTo-Json -Compress @{ installedFiles = $installed }
[System.IO.File]::WriteAllText((Join-Path $extensionDir "__info.json"), $info)

$installedBridge = Join-Path $extensionDir "aseprite-mcp-bridge.lua"
if ((Get-FileHash -LiteralPath $luaSourcePath -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $installedBridge -Algorithm SHA256).Hash) {
    Write-Error "The installed extension does not match the packaged source."
    exit 1
}
# Earlier versions of this installer left a second copy of the bridge here.
$oldScript = Join-Path $asepriteBaseDir "scripts\aseprite-bridge.lua"
if (Test-Path -LiteralPath $oldScript) {
    Remove-Item -LiteralPath $oldScript -Force
    Write-Host "[OK] Removed the old copy of the bridge from the scripts folder." -ForegroundColor Green
}
Write-Host "[OK] Extension installed, SHA-256 verified:" -ForegroundColor Green
Write-Host "  $extensionDir" -ForegroundColor White
Write-Host "Restart Aseprite. On the first security prompt, choose 'Give full trust to this script'." -ForegroundColor Yellow
