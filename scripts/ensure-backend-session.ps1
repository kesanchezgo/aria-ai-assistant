param(
    [string]$ConfigPath = "src/AIAssistant.ClientApp/appsettings.json"
)

$ErrorActionPreference = "Stop"

function Normalize-BaseUrl {
    param([string]$Value)

    if ([string]::IsNullOrWhiteSpace($Value)) {
        return "http://127.0.0.1:8010/"
    }

    $trimmed = $Value.Trim()
    if (-not $trimmed.EndsWith("/")) {
        $trimmed += "/"
    }

    return $trimmed
}

function Resolve-MaybeRelativePath {
    param(
        [string]$Value,
        [string]$BaseDirectory
    )

    if ([string]::IsNullOrWhiteSpace($Value)) {
        return ""
    }

    if ([System.IO.Path]::IsPathRooted($Value)) {
        return $Value
    }

    return [System.IO.Path]::GetFullPath((Join-Path $BaseDirectory $Value))
}

function Get-Sessions {
    param([string]$BaseUrl)

    return Invoke-RestMethod -Uri ("{0}sessions" -f $BaseUrl) -Method Get -TimeoutSec 20
}

function Try-ImportBundle {
    param(
        [string]$BaseUrl,
        [string]$BundlePath,
        [bool]$StrictCheck
    )

    if ([string]::IsNullOrWhiteSpace($BundlePath)) {
        Write-Host "[INFO] Import omitido: Api.SessionBundlePath vacio."
        return $false
    }

    if (-not (Test-Path $BundlePath)) {
        Write-Host "[WARN] Import omitido: bundle no existe: $BundlePath"
        return $false
    }

    $bundle = Get-Content -Raw -Path $BundlePath | ConvertFrom-Json
    $payload = [pscustomobject]@{
        bundle = $bundle
        strict_check = $StrictCheck
    }

    $response = Invoke-RestMethod -Uri ("{0}sessions/import" -f $BaseUrl) -Method Post -ContentType "application/json" -Body ($payload | ConvertTo-Json -Depth 100) -TimeoutSec 60
    $sessionId = $response.session_id

    if (-not [string]::IsNullOrWhiteSpace($sessionId)) {
        Write-Host "[OK] Sesion importada desde bundle: $sessionId"
    } else {
        Write-Host "[INFO] Import ejecutado sin session_id explicito; verificando /sessions."
    }

    return $true
}

function Try-Bootstrap {
    param(
        [string]$BaseUrl,
        [string]$CaptureFile,
        [bool]$StrictCheck
    )

    if ([string]::IsNullOrWhiteSpace($CaptureFile)) {
        Write-Host "[WARN] Bootstrap omitido: BootstrapCaptureFile vacio."
        return $false
    }

    if (-not (Test-Path $CaptureFile)) {
        Write-Host "[WARN] Bootstrap omitido: capture file no existe: $CaptureFile"
        return $false
    }

    $payload = [pscustomobject]@{
        capture_file = $CaptureFile
        strict_check = $StrictCheck
    }

    try {
        $response = Invoke-RestMethod -Uri ("{0}sessions/bootstrap" -f $BaseUrl) -Method Post -ContentType "application/json" -Body ($payload | ConvertTo-Json -Depth 20) -TimeoutSec 60
        $sessionId = $response.session_id
        if (-not [string]::IsNullOrWhiteSpace($sessionId)) {
            Write-Host "[OK] Sesion creada por bootstrap: $sessionId"
        } else {
            Write-Host "[INFO] Bootstrap ejecutado sin session_id explicito; verificando /sessions."
        }
        return $true
    } catch {
        Write-Host "[WARN] Bootstrap fallo: $($_.Exception.Message)"
        return $false
    }
}

$configFullPath = Resolve-MaybeRelativePath -Value $ConfigPath -BaseDirectory (Get-Location).Path
if (-not (Test-Path $configFullPath)) {
    Write-Host "[WARN] Config no encontrada en $configFullPath. Se usaran defaults."
    $cfg = [pscustomobject]@{
        Api = [pscustomobject]@{
            BaseUrl = "http://127.0.0.1:8010/"
            SessionBundlePath = ""
            SessionImportStrictCheck = $true
            BootstrapCaptureFile = "capture.ndjson"
        }
    }
} else {
    $cfg = Get-Content -Raw -Path $configFullPath | ConvertFrom-Json
}

$repoRoot = (Get-Location).Path
$baseUrl = Normalize-BaseUrl $cfg.Api.BaseUrl
$bundlePath = Resolve-MaybeRelativePath -Value $cfg.Api.SessionBundlePath -BaseDirectory $repoRoot
$strictCheck = [bool]$cfg.Api.SessionImportStrictCheck
$captureFile = Resolve-MaybeRelativePath -Value $cfg.Api.BootstrapCaptureFile -BaseDirectory $repoRoot

try {
    $sessions = Get-Sessions -BaseUrl $baseUrl
    if ([int]$sessions.count -gt 0) {
        Write-Host "[OK] Ya hay sesiones activas: $($sessions.count)"
        exit 0
    }

    Write-Host "[INFO] sessions=0. Intentando import y fallback bootstrap..."

    $null = Try-ImportBundle -BaseUrl $baseUrl -BundlePath $bundlePath -StrictCheck $strictCheck

    $sessions = Get-Sessions -BaseUrl $baseUrl
    if ([int]$sessions.count -gt 0) {
        Write-Host "[OK] Sesion activa despues de import: $($sessions.sessions[0])"
        exit 0
    }

    $null = Try-Bootstrap -BaseUrl $baseUrl -CaptureFile $captureFile -StrictCheck $strictCheck

    $sessions = Get-Sessions -BaseUrl $baseUrl
    if ([int]$sessions.count -gt 0) {
        Write-Host "[OK] Sesion activa despues de bootstrap: $($sessions.sessions[0])"
        exit 0
    }

    Write-Host "[WARN] sessions sigue en 0. Revisa SessionBundlePath o BootstrapCaptureFile."
    exit 2
} catch {
    Write-Host "[WARN] No se pudo asegurar sesion: $($_.Exception.Message)"
    exit 1
}