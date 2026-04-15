@echo off
setlocal EnableExtensions

set "ROOT=%~dp0"
pushd "%ROOT%" >nul

set "SOLUTION=AIAssistant.sln"
set "PROJECT=src\AIAssistant.ClientApp\AIAssistant.ClientApp.csproj"
set "SESSION_ENSURE_SCRIPT=scripts\ensure-backend-session.ps1"
set "API_HEALTH_URL=http://127.0.0.1:8010/health"
set "SKIP_BUILD=0"
set "SKIP_API_CHECK=0"
set "SKIP_SESSION_ENSURE=0"

:parse_args
if "%~1"=="" goto args_done

if /I "%~1"=="--no-build" (
    set "SKIP_BUILD=1"
) else if /I "%~1"=="--skip-api-check" (
    set "SKIP_API_CHECK=1"
) else if /I "%~1"=="--skip-session-ensure" (
    set "SKIP_SESSION_ENSURE=1"
) else if /I "%~1"=="--help" (
    goto help
) else (
    echo [WARN] Argumento no reconocido: %~1
)

shift
goto parse_args

:args_done
where dotnet >nul 2>&1
if errorlevel 1 (
    echo [ERROR] .NET SDK no encontrado en PATH.
    goto fail
)

if not "%SKIP_API_CHECK%"=="0" goto after_api_check
echo [INFO] Verificando API en %API_HEALTH_URL% ...
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $null = Invoke-RestMethod -Uri '%API_HEALTH_URL%' -Method Get -TimeoutSec 3; Write-Host '[OK] API disponible.'; exit 0 } catch { Write-Host '[WARN] API no disponible por ahora. Se intentara ejecutar la app de todos modos.'; exit 0 }"

:after_api_check

if "%SKIP_SESSION_ENSURE%"=="1" goto after_session_ensure

if not exist "%SESSION_ENSURE_SCRIPT%" (
    echo [WARN] No se encontro %SESSION_ENSURE_SCRIPT%.
    echo [WARN] Se omite verificacion automatica de sesion.
    goto after_session_ensure
)

echo [INFO] Verificando sesion activa en backend...
powershell -NoProfile -ExecutionPolicy Bypass -File "%SESSION_ENSURE_SCRIPT%" -ConfigPath "src\AIAssistant.ClientApp\appsettings.json"
if errorlevel 1 (
    echo [WARN] No se pudo garantizar sesion activa.
    echo [WARN] La app intentara recuperarla al iniciar.
)

:after_session_ensure

if "%SKIP_BUILD%"=="0" (
    echo [INFO] Restaurando paquetes...
    dotnet restore "%SOLUTION%"
    if errorlevel 1 (
        echo [ERROR] Fallo dotnet restore.
        goto fail
    )

    echo [INFO] Compilando solucion...
    dotnet build "%SOLUTION%"
    if errorlevel 1 (
        echo [ERROR] Fallo dotnet build.
        goto fail
    )
) else (
    echo [INFO] Omitiendo build con --no-build.
)

echo [INFO] Ejecutando app WPF...
dotnet run --project "%PROJECT%"
if errorlevel 1 (
    echo [ERROR] Fallo dotnet run.
    goto fail
)

echo [OK] Ejecucion finalizada.
set "EXITCODE=0"
goto cleanup

:help
echo Uso:
echo   %~n0 [--no-build] [--skip-api-check] [--skip-session-ensure] [--help]
echo.
echo Opciones:
echo   --no-build        Omite restore/build y ejecuta solo dotnet run.
echo   --skip-api-check  No consulta /health antes de ejecutar.
echo   --skip-session-ensure  No intenta import/bootstrap automatico si sessions=0.
echo   --help            Muestra esta ayuda.
set "EXITCODE=0"
goto cleanup

:fail
echo.
echo Recomendaciones:
echo   1) Ejecuta: dotnet --info
echo   2) Verifica API: http://127.0.0.1:8010/health
set "EXITCODE=1"
goto cleanup

:cleanup
popd >nul
endlocal & exit /b %EXITCODE%