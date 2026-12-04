# Remove media cat on Windows (downloads are never touched).
#
#   irm https://raw.githubusercontent.com/MuhammadKaifNazeer/media-cat/main/scripts/uninstall.ps1 | iex
#   .\scripts\uninstall.ps1

[CmdletBinding()]
param(
    [switch]$Help
)

$mcPrevErrorActionPreference = $ErrorActionPreference
$ErrorActionPreference = "Stop"
try {
try {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding
} catch {
    # Older hosts may not allow changing the output encoding.
}

$Share = if ($env:MEDIACAT_HOME) {
    $env:MEDIACAT_HOME
} else {
    $LocalAppData = if ($env:LOCALAPPDATA) {
        $env:LOCALAPPDATA
    } else {
        [Environment]::GetFolderPath("LocalApplicationData")
    }
    Join-Path $LocalAppData "mediacat"
}
$BinDir = Join-Path $Share "bin"

if ($Help) {
    Write-Host ""
    Write-Host "  media cat uninstall"
    Write-Host ""
    Write-Host "  Removes $Share and its PATH entry. Downloads are left alone."
    Write-Host ""
    return
}

Write-Host ""
Write-Host "  media cat uninstall" -ForegroundColor Yellow
Write-Host ""

if (Test-Path $Share) {
    Remove-Item -Recurse -Force $Share
    Write-Host "  ✔ removed $Share" -ForegroundColor Green
}

$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
if ($userPath) {
    $target = $BinDir.TrimEnd('\')
    $parts = $userPath -split ';' | Where-Object {
        $_ -and ($_.TrimEnd('\') -ne $target)
    }
    $newPath = $parts -join ';'
    if ($newPath -ne $userPath) {
        [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
        Write-Host "  ✔ cleaned PATH entry" -ForegroundColor Green
    }
}

Write-Host ""
Write-Host "  Your downloads were left alone." -ForegroundColor DarkGray
Write-Host ""
} finally {
    $ErrorActionPreference = $mcPrevErrorActionPreference
}
