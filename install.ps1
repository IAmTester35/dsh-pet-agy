<#
.SYNOPSIS
  One-command installer for DSH Pet for Antigravity (dsh-pet-agy) on Windows.
.DESCRIPTION
  Installs the plugin into %USERPROFILE%\.gemini\config\plugins\dsh-pet-agy,
  downloads the base dsh-pet animation assets from npm, and downloads Electron
  if not already available on the machine.
#>
param(
  [string]$Repo = "khoadz2609/dsh-pet-agy",
  [string]$Branch = "main",
  [string]$ElectronVersion = "45.5.0",
  [switch]$SkipElectron
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$PluginsRoot = Join-Path $env:USERPROFILE ".gemini\config\plugins"
$InstallDir  = Join-Path $PluginsRoot "dsh-pet-agy"
$DshElectron = Join-Path $env:USERPROFILE ".dsh\electron\electron.exe"
$DshAssets   = Join-Path $env:USERPROFILE ".dsh\profiles\desktop\node_modules\dsh-pet\assets\webm"

Write-Host ""
Write-Host "=== DSH Pet for Antigravity (dsh-pet-agy) Installer ===" -ForegroundColor Cyan

# 1. Download or update plugin repository
New-Item -ItemType Directory -Force -Path $PluginsRoot | Out-Null

$hasGit = [bool](Get-Command git -ErrorAction SilentlyContinue)
if (Test-Path (Join-Path $InstallDir ".git")) {
  if ($hasGit) {
    Write-Host "[1/3] Updating existing plugin in $InstallDir ..."
    git -C $InstallDir pull --ff-only
  }
} else {
  if ($hasGit -and -not (Test-Path $InstallDir)) {
    Write-Host "[1/3] Cloning https://github.com/$Repo.git ..."
    git clone --depth 1 --branch $Branch "https://github.com/$Repo.git" $InstallDir
  } else {
    Write-Host "[1/3] Downloading repository archive ($Repo@$Branch) ..."
    $tmpZip = Join-Path $env:TEMP "dsh-pet-agy-$PID.zip"
    $tmpExt = Join-Path $env:TEMP "dsh-pet-agy-$PID"
    Invoke-WebRequest -Uri "https://github.com/$Repo/archive/refs/heads/$Branch.zip" -OutFile $tmpZip -UseBasicParsing
    if (Test-Path $tmpExt) { Remove-Item -Recurse -Force $tmpExt }
    Expand-Archive -Path $tmpZip -DestinationPath $tmpExt -Force
    $inner = Get-ChildItem -Directory $tmpExt | Select-Object -First 1
    New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
    Copy-Item -Path (Join-Path $inner.FullName "*") -Destination $InstallDir -Recurse -Force
    Remove-Item -Force $tmpZip -ErrorAction SilentlyContinue
    Remove-Item -Recurse -Force $tmpExt -ErrorAction SilentlyContinue
  }
}

# 2. Fetch base dsh-pet WebM + click sound assets (if not already available)
$VendorRoot = Join-Path $InstallDir "vendor\dsh-pet"
$VendorWebm = Join-Path $VendorRoot "assets\webm"

$existingClips = @()
if (Test-Path $VendorWebm) { $existingClips = @(Get-ChildItem -Path $VendorWebm -Filter "*.webm" -ErrorAction SilentlyContinue) }
$dshClips = @()
if (Test-Path $DshAssets) { $dshClips = @(Get-ChildItem -Path $DshAssets -Filter "*.webm" -ErrorAction SilentlyContinue) }

if ($existingClips.Count -ge 50) {
  Write-Host "[2/3] Base dsh-pet animations already present ($($existingClips.Count) clips)." -ForegroundColor Green
} elseif ($dshClips.Count -ge 50) {
  Write-Host "[2/3] Reusing existing dsh-pet animations from ~/.dsh ($($dshClips.Count) clips)." -ForegroundColor Green
} else {
  Write-Host "[2/3] Fetching base dsh-pet animations from npm registry ..."
  $meta = Invoke-RestMethod -Uri "https://registry.npmjs.org/dsh-pet/latest" -UseBasicParsing
  $tarUrl = $meta.dist.tarball
  if (-not $tarUrl) { throw "Could not resolve dsh-pet tarball URL from npm registry." }
  $tgzPath = Join-Path $env:TEMP "dsh-pet-pkg-$PID.tgz"
  $extractTmp = Join-Path $env:TEMP "dsh-pet-pkg-$PID"
  Write-Host "      Downloading $tarUrl ..."
  Invoke-WebRequest -Uri $tarUrl -OutFile $tgzPath -UseBasicParsing
  New-Item -ItemType Directory -Force -Path $extractTmp | Out-Null
  tar.exe -xzf $tgzPath -C $extractTmp "package/assets/webm" "package/assets/sound"
  New-Item -ItemType Directory -Force -Path (Join-Path $VendorRoot "assets") | Out-Null
  Copy-Item -Path (Join-Path $extractTmp "package\assets\webm") -Destination (Join-Path $VendorRoot "assets") -Recurse -Force
  if (Test-Path (Join-Path $extractTmp "package\assets\sound")) {
    Copy-Item -Path (Join-Path $extractTmp "package\assets\sound") -Destination (Join-Path $VendorRoot "assets") -Recurse -Force
  }
  Remove-Item -Force $tgzPath -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force $extractTmp -ErrorAction SilentlyContinue
  $count = @(Get-ChildItem -Path $VendorWebm -Filter "*.webm" -ErrorAction SilentlyContinue).Count
  Write-Host "      Extracted $count base WebM clips." -ForegroundColor Green
}

# 3. Ensure Electron binary is present for the floating Antigravity overlay
$LocalElectronDir = Join-Path $InstallDir "electron"
$LocalElectronExe = Join-Path $LocalElectronDir "electron.exe"

if ($SkipElectron) {
  Write-Host "[3/3] Skipped Electron download (-SkipElectron). Side Pane mode still works." -ForegroundColor Yellow
} elseif (Test-Path $LocalElectronExe) {
  Write-Host "[3/3] Electron already installed at $LocalElectronExe." -ForegroundColor Green
} elseif (Test-Path $DshElectron) {
  Write-Host "[3/3] Reusing existing Electron binary from $DshElectron." -ForegroundColor Green
} else {
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }
  $zipName = "electron-v$ElectronVersion-win32-$arch.zip"
  $urls = @(
    "https://github.com/electron/electron/releases/download/v$ElectronVersion/$zipName",
    "https://npmmirror.com/mirrors/electron/$ElectronVersion/$zipName"
  )
  $elZip = Join-Path $env:TEMP "electron-$ElectronVersion-$PID.zip"
  $downloaded = $false
  Write-Host "[3/3] Downloading Electron v$ElectronVersion (win32-$arch) for transparent overlay ..."
  foreach ($u in $urls) {
    try {
      Write-Host "      Trying $u ..."
      Invoke-WebRequest -Uri $u -OutFile $elZip -UseBasicParsing
      $downloaded = $true
      break
    } catch {
      Write-Host "      Mirror failed, trying next ..." -ForegroundColor Yellow
    }
  }
  if (-not $downloaded) {
    Write-Host "      Could not download Electron automatically. You can still use Side Pane mode or retry later." -ForegroundColor Yellow
  } else {
    New-Item -ItemType Directory -Force -Path $LocalElectronDir | Out-Null
    Expand-Archive -Path $elZip -DestinationPath $LocalElectronDir -Force
    Remove-Item -Force $elZip -ErrorAction SilentlyContinue
    if (Test-Path $LocalElectronExe) {
      Write-Host "      Electron ready at $LocalElectronExe." -ForegroundColor Green
    }
  }
}

Write-Host ""
Write-Host "Install complete!" -ForegroundColor Green
Write-Host "Next step:" -ForegroundColor Cyan
Write-Host "  1. Open (or restart) Google Antigravity Desktop."
Write-Host "  2. The transparent pet will appear automatically at the bottom-right corner of Antigravity."
Write-Host "  3. Right-click the pet for Vietnamese controls, or open 'DSH Pet for Antigravity' in Side Pane."
Write-Host ""
