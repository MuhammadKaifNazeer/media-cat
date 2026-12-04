# media cat installer for Windows
#
#   irm https://raw.githubusercontent.com/MuhammadKaifNazeer/media-cat/main/install.ps1 | iex
#   .\install.ps1
#
# Installs:
#   %LOCALAPPDATA%\mediacat\              app + private venv + yt-dlp
#   %LOCALAPPDATA%\mediacat\bin\mediacat.cmd
#
# Options:
#   -NoFFmpeg    don't download ffmpeg
#   -Version     print the installer version
#   -Help        show this help

[CmdletBinding()]
param(
    [switch]$NoFFmpeg,
    [switch]$Version,
    [switch]$Help
)

$mcPrevErrorActionPreference = $ErrorActionPreference
$mcPrevProgressPreference = $ProgressPreference
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
try {
try {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding
} catch {
    # Older hosts may not allow changing the output encoding.
}
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
} catch {
    # PowerShell 7 already negotiates TLS correctly.
}

$InstallerVersion = "1.2.0"
$AppName = "media cat"
$RawBase = if ($env:MEDIACAT_RAW_BASE) {
    $env:MEDIACAT_RAW_BASE.TrimEnd("/")
} else {
    "https://raw.githubusercontent.com/MuhammadKaifNazeer/media-cat/main"
}
$LocalAppData = if ($env:LOCALAPPDATA) {
    $env:LOCALAPPDATA
} else {
    [Environment]::GetFolderPath("LocalApplicationData")
}
$DefaultShare = Join-Path $LocalAppData "mediacat"
$Share = if ($env:MEDIACAT_HOME) {
    $env:MEDIACAT_HOME
} else {
    $DefaultShare
}
$Venv = Join-Path $Share "venv"
$VenvPython = Join-Path $Venv "Scripts\python.exe"
$BinDir = Join-Path $Share "bin"
$Shim = Join-Path $BinDir "mediacat.cmd"
$AppFile = Join-Path $Share "mediacat.py"

function Write-Step([string]$Message) {
    Write-Host "  · $Message" -ForegroundColor DarkGray
}
function Write-Ok([string]$Message) {
    Write-Host "  ✔ $Message" -ForegroundColor Green
}
function Write-Warn([string]$Message) {
    Write-Host "  ! $Message" -ForegroundColor Yellow
}
function Fail([string]$Message) {
    Write-Host ""
    Write-Host "  ✖ $Message" -ForegroundColor Red
    throw "media cat installer stopped."
}

if ($Version) {
    Write-Host "media cat installer $InstallerVersion"
    return
}
if ($Help) {
    Write-Host ""
    Write-Host "  $AppName installer $InstallerVersion" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "  Usage: .\install.ps1 [-NoFFmpeg]"
    Write-Host ""
    Write-Host "    -NoFFmpeg   do not download a static ffmpeg build"
    Write-Host ""
    Write-Host "  One command:"
    Write-Host "    irm https://raw.githubusercontent.com/MuhammadKaifNazeer/media-cat/main/install.ps1 | iex"
    Write-Host ""
    return
}

Write-Host ""
Write-Host "  $AppName" -ForegroundColor Yellow
Write-Host ""

# --------------------------------------------------------------- python ----
$PythonExe = $null
$PythonArgs = @()
$candidates = @(
    @{ Exe = "py"; Args = @("-3") },
    @{ Exe = "python"; Args = @() },
    @{ Exe = "python3"; Args = @() }
)

foreach ($candidate in $candidates) {
    $command = Get-Command $candidate.Exe -ErrorAction SilentlyContinue
    if (-not $command) { continue }
    $exe = $candidate.Exe
    $testArgs = $candidate.Args
    try {
        & $exe @testArgs -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 9) else 1)" 2>$null
        if ($LASTEXITCODE -eq 0) {
            $PythonExe = $exe
            $PythonArgs = $testArgs
            break
        }
    } catch {
        continue
    }
}

if (-not $PythonExe) {
    Fail "Python 3.9+ was not found. Install it with:  winget install Python.Python.3.12"
}

$pyVersion = & $PythonExe @PythonArgs -c "import sys; print('.'.join(map(str, sys.version_info[:3])))"
Write-Ok "python $pyVersion"

# ----------------------------------------------------------------- venv ----
New-Item -ItemType Directory -Force -Path $Share, $BinDir | Out-Null

if (-not (Test-Path $VenvPython)) {
    Write-Step "creating a private environment…"
    & $PythonExe @PythonArgs -m venv $Venv
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $VenvPython)) {
        Fail "could not create a virtualenv."
    }
}

& $VenvPython -m pip install --quiet --disable-pip-version-check --upgrade pip | Out-Null

Write-Step "installing yt-dlp…"
& $VenvPython -m pip install --quiet --disable-pip-version-check --upgrade yt-dlp
if ($LASTEXITCODE -ne 0) {
    Fail "could not install yt-dlp. Check your connection and try again."
}

$Ytdlp = Join-Path $Venv "Scripts\yt-dlp.exe"
$ytdlpVersion = if (Test-Path $Ytdlp) { (& $Ytdlp --version) 2>$null } else { "unknown" }
Write-Ok "yt-dlp $ytdlpVersion"

# ------------------------------------------------------------------ app ----
$localSource = $null
if ($env:MEDIACAT_SOURCE) {
    $localSource = $env:MEDIACAT_SOURCE
} elseif ($PSScriptRoot -and (Test-Path (Join-Path $PSScriptRoot "src\mediacat.py"))) {
    $localSource = Join-Path $PSScriptRoot "src\mediacat.py"
} elseif ($PSScriptRoot -and (Test-Path (Join-Path $PSScriptRoot "..\src\mediacat.py"))) {
    $localSource = Join-Path $PSScriptRoot "..\src\mediacat.py"
}

if ($localSource -and $localSource -match '^https?://') {
    Write-Step "downloading media cat…"
    Invoke-WebRequest -UseBasicParsing -Uri $localSource -OutFile $AppFile
} elseif ($localSource) {
    Write-Step "installing media cat from $localSource"
    Copy-Item -Force $localSource $AppFile
} else {
    Write-Step "downloading media cat…"
    Invoke-WebRequest -UseBasicParsing -Uri "$RawBase/src/mediacat.py" -OutFile $AppFile
}

if (-not (Test-Path $AppFile) -or (Get-Item $AppFile).Length -eq 0) {
    Fail "the downloaded app is empty. Set MEDIACAT_RAW_BASE to your repo and retry."
}
if (-not (Select-String -Path $AppFile -Pattern "media cat" -Quiet)) {
    Fail "the downloaded app doesn't look right."
}

# ----------------------------------------------------------------- shim ----
# When installed in the default folder, let cmd.exe expand LOCALAPPDATA so the
# shim stays pure ASCII even for usernames with accents or non-Latin scripts.
$useEnvPaths = $env:LOCALAPPDATA -and ($Share -eq $DefaultShare)
if ($useEnvPaths) {
    $shimPython = '%LOCALAPPDATA%\mediacat\venv\Scripts\python.exe'
    $shimApp = '%LOCALAPPDATA%\mediacat\mediacat.py'
} else {
    $shimPython = $VenvPython
    $shimApp = $AppFile
}

$shimLines = @(
    '@echo off',
    'setlocal',
    'chcp 65001 >nul 2>&1',
    'set "PYTHONUTF8=1"',
    ('"{0}" "{1}" %*' -f $shimPython, $shimApp)
)
$shimText = ($shimLines -join "`r`n") + "`r`n"
# cmd.exe reads .cmd files in the system code page, not UTF-8.
$ansi = [System.Text.Encoding]::GetEncoding(
    [System.Globalization.CultureInfo]::CurrentCulture.TextInfo.ANSICodePage
)
[System.IO.File]::WriteAllText($Shim, $shimText, $ansi)

$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not $userPath) { $userPath = "" }
$parts = $userPath -split ';' | Where-Object { $_ }
if ($parts -notcontains $BinDir) {
    $newPath = (@($BinDir) + $parts) -join ';'
    [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
}
$env:Path = "$BinDir;$env:Path"
Write-Ok "installed $Shim"

$selfCheck = & $VenvPython $AppFile --version 2>$null
if ($LASTEXITCODE -ne 0 -or -not $selfCheck) {
    Fail "media cat installed but could not start. Check the Python install and try again."
}
Write-Ok "self-check: $($selfCheck -join ' ')"

# --------------------------------------------------------------- ffmpeg ----
$ffmpeg = Get-Command ffmpeg -ErrorAction SilentlyContinue
$localFfmpeg = Join-Path $BinDir "ffmpeg.exe"

if ($ffmpeg) {
    Write-Ok "ffmpeg $((& ffmpeg -version 2>$null | Select-Object -First 1) -replace '^ffmpeg version ', '' -replace ' .*$', '')"
} elseif (Test-Path $localFfmpeg) {
    Write-Ok "ffmpeg (bundled)"
} elseif ($NoFFmpeg) {
    Write-Warn "ffmpeg is missing — install it with:  winget install Gyan.FFmpeg"
} else {
    Write-Step "downloading ffmpeg (about 120 MB)…"
    $tmp = Join-Path $env:TEMP ("mediacat-ffmpeg-" + [guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Force -Path $tmp | Out-Null
    $zip = Join-Path $tmp "ffmpeg.zip"
    try {
        $url = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip"
        if (Get-Command curl.exe -ErrorAction SilentlyContinue) {
            & curl.exe -fsSL --retry 3 $url -o $zip
            if ($LASTEXITCODE -ne 0) { throw "curl failed" }
        } else {
            Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip
        }
        Expand-Archive -Path $zip -DestinationPath $tmp -Force
        $ffmpegFile = Get-ChildItem -Path $tmp -Filter "ffmpeg.exe" -Recurse | Select-Object -First 1
        $ffprobeFile = Get-ChildItem -Path $tmp -Filter "ffprobe.exe" -Recurse | Select-Object -First 1
        if (-not $ffmpegFile) { throw "ffmpeg.exe not found in archive" }
        Copy-Item -Force $ffmpegFile.FullName $localFfmpeg
        if ($ffprobeFile) {
            Copy-Item -Force $ffprobeFile.FullName (Join-Path $BinDir "ffprobe.exe")
        }
        Write-Ok "ffmpeg installed (static build)"
    } catch {
        Write-Warn "could not download ffmpeg — install it with:  winget install Gyan.FFmpeg"
    } finally {
        Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
    }
}

# -------------------------------------------------------------- success ----
Write-Host ""
Write-Ok "mediacat $InstallerVersion is ready"
Write-Host ""
Write-Host "  try it" -ForegroundColor DarkGray
Write-Host '    mediacat "<url>"'
Write-Host '    mediacat -d "<url>"'
Write-Host ""
Write-Host "  Open a new terminal if 'mediacat' is not found yet." -ForegroundColor DarkGray
Write-Host ""
} finally {
    $ErrorActionPreference = $mcPrevErrorActionPreference
    $ProgressPreference = $mcPrevProgressPreference
}
