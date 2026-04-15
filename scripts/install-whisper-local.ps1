[CmdletBinding()]
param(
    [string]$RepoRoot,
    [switch]$UseBlas,
    [switch]$ForceDownload,
    [switch]$SkipAppSettingsUpdate
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Resolve-RepoRoot {
    param([string]$InputRoot)

    if (-not [string]::IsNullOrWhiteSpace($InputRoot)) {
        return (Resolve-Path $InputRoot).Path
    }

    $scriptRoot = Split-Path -Parent $PSCommandPath
    return (Resolve-Path (Join-Path $scriptRoot ".." )).Path
}

function Download-File {
    param(
        [Parameter(Mandatory = $true)][string]$Url,
        [Parameter(Mandatory = $true)][string]$OutFile,
        [switch]$Force
    )

    if ((Test-Path $OutFile) -and -not $Force) {
        Write-Host "Usando cache existente: $OutFile"
        return
    }

    Write-Host "Descargando: $Url"
    Invoke-WebRequest -Uri $Url -OutFile $OutFile -Headers @{ "User-Agent" = "AIAssistant-WhisperInstaller" }
}

$repoRoot = Resolve-RepoRoot -InputRoot $RepoRoot
$installRoot = Join-Path $repoRoot ".local\whisper"
$binDir = Join-Path $installRoot "bin"
$modelDir = Join-Path $installRoot "models"
$tmpDir = Join-Path $installRoot "tmp"
$extractDir = Join-Path $tmpDir "extract"
$appSettingsPath = Join-Path $repoRoot "src\AIAssistant.ClientApp\appsettings.json"

New-Item -ItemType Directory -Force -Path $binDir | Out-Null
New-Item -ItemType Directory -Force -Path $modelDir | Out-Null
New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null

$release = Invoke-RestMethod -Uri "https://api.github.com/repos/ggml-org/whisper.cpp/releases/latest" -Headers @{ "User-Agent" = "AIAssistant-WhisperInstaller" }
$assetName = if ($UseBlas) { "whisper-blas-bin-x64.zip" } else { "whisper-bin-x64.zip" }
$asset = $release.assets | Where-Object { $_.name -eq $assetName } | Select-Object -First 1

if ($null -eq $asset) {
    throw "No se encontro asset '$assetName' en release $($release.tag_name)."
}

$zipPath = Join-Path $tmpDir $assetName
Download-File -Url $asset.browser_download_url -OutFile $zipPath -Force:$ForceDownload

if (Test-Path $extractDir) {
    Remove-Item -Recurse -Force $extractDir
}

Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force

$cliCandidates = Get-ChildItem -Path $extractDir -Recurse -File |
    Where-Object { $_.Name -in @("whisper-cli.exe", "whisper-whisper-cli.exe", "main.exe") }

$cliCandidate = $cliCandidates |
    Sort-Object `
        @{ Expression = {
                switch ($_.Name.ToLowerInvariant()) {
                    "whisper-cli.exe" { 0; break }
                    "whisper-whisper-cli.exe" { 1; break }
                    "main.exe" { 2; break }
                    default { 9; break }
                }
            } },
        @{ Expression = { $_.Length }; Descending = $true } |
    Select-Object -First 1

if ($null -eq $cliCandidate) {
    throw "No se encontro whisper-cli.exe/whisper-whisper-cli.exe/main.exe en el paquete descargado."
}

$cliSourceDir = $cliCandidate.DirectoryName
$cliTargetPath = Join-Path $binDir "whisper-cli.exe"
Copy-Item -Path $cliCandidate.FullName -Destination $cliTargetPath -Force

Get-ChildItem -Path $cliSourceDir -Filter "*.dll" -File | ForEach-Object {
    Copy-Item -Path $_.FullName -Destination (Join-Path $binDir $_.Name) -Force
}

$modelPath = Join-Path $modelDir "ggml-small.bin"
$modelUrl = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin"
Download-File -Url $modelUrl -OutFile $modelPath -Force:$ForceDownload

$threads = [Math]::Max(4, [Math]::Floor([Environment]::ProcessorCount / 2))

if (-not $SkipAppSettingsUpdate) {
    if (-not (Test-Path $appSettingsPath)) {
        throw "No existe appsettings.json en: $appSettingsPath"
    }

    $json = Get-Content -Path $appSettingsPath -Raw | ConvertFrom-Json
    if ($null -eq $json.Transcription) {
        $json | Add-Member -MemberType NoteProperty -Name "Transcription" -Value ([pscustomobject]@{})
    }

    $json.Transcription.Enabled = $true
    $json.Transcription.Engine = "WhisperLocal"
    $json.Transcription.WhisperExecutablePath = $cliTargetPath
    $json.Transcription.WhisperModelPath = $modelPath
    $json.Transcription.WhisperThreads = [int]$threads

    $json | ConvertTo-Json -Depth 20 | Set-Content -Path $appSettingsPath -Encoding UTF8
}

try {
    $helpOutput = & $cliTargetPath --help 2>&1 | Select-Object -First 1
    if (-not [string]::IsNullOrWhiteSpace($helpOutput)) {
        Write-Host "whisper-cli listo: $helpOutput"
    }
}
catch {
    Write-Warning "No se pudo ejecutar whisper-cli para verificacion rapida: $($_.Exception.Message)"
}

Write-Host ""
Write-Host "Instalacion Whisper local completada."
Write-Host "RepoRoot: $repoRoot"
Write-Host "Executable: $cliTargetPath"
Write-Host "Model: $modelPath"
Write-Host "Threads: $threads"
Write-Host "AppSettings actualizado: $(-not $SkipAppSettingsUpdate)"
