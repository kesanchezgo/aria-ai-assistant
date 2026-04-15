using AIAssistant.Infrastructure.ApiClient;
using AIAssistant.Shared.Contracts.Api;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using System.IO;
using System.Text.Json;

namespace AIAssistant.Core.Session;

public sealed class SessionManager : ISessionManager
{
    private readonly IAiRequestApiClient _apiClient;
    private readonly SessionHealthOptions _options;
    private readonly ApiClientOptions _apiOptions;
    private readonly ILogger<SessionManager> _logger;

    public SessionManager(
        IAiRequestApiClient apiClient,
        SessionHealthOptions options,
        IOptions<ApiClientOptions> apiOptions,
        ILogger<SessionManager> logger)
    {
        _apiClient = apiClient;
        _options = options;
        _apiOptions = apiOptions.Value;
        _logger = logger;
    }

    public async Task<SessionBootstrapResult> EnsureSessionReadyAsync(CancellationToken cancellationToken = default)
    {
        var health = await _apiClient.GetHealthAsync(cancellationToken);
        if (!health.Ok)
        {
            throw new InvalidOperationException("El API remoto no esta saludable.");
        }

        _logger.LogInformation("Health OK. Sesiones activas: {Sessions}", health.ActiveSessions);

        var sessions = await _apiClient.ListSessionsAsync(cancellationToken);
        var sessionId = sessions.Sessions.FirstOrDefault();

        if (string.IsNullOrWhiteSpace(sessionId))
        {
            _logger.LogInformation("No hay sesiones activas. Intentando import/bootstrap...");
            sessionId = await TryRecoverSessionIdAsync(cancellationToken);
        }

        if (string.IsNullOrWhiteSpace(sessionId))
        {
            throw new InvalidOperationException(
                "API conectada pero sin session_id utilizable. " +
                "Si tu backend persiste sesiones en memoria, importa bundle (/sessions/import) " +
                "o ejecuta bootstrap con flow NDJSON valido.");
        }

        var status = await _apiClient.GetSessionStatusAsync(sessionId, cancellationToken);
        var watchdog = await _apiClient.GetSessionWatchdogAsync(sessionId, 900, cancellationToken);

        _logger.LogInformation(
            "Sesion lista: {SessionId}, modo={Mode}, bearerSecondsLeft={Seconds}",
            sessionId,
            status.Mode,
            watchdog.Watchdog.BearerSecondsLeft);

        return new SessionBootstrapResult(sessionId, status, watchdog);
    }

    public Task<SessionWatchdogResponse> RefreshWatchdogAsync(
        string sessionId,
        int warnBeforeSeconds = 900,
        CancellationToken cancellationToken = default)
    {
        return _apiClient.GetSessionWatchdogAsync(sessionId, warnBeforeSeconds, cancellationToken);
    }

    public async Task<SessionHealthState> EnsureSessionHealthAsync(
        string sessionId,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(sessionId))
        {
            return new SessionHealthState(false, false, 0, "SessionId vacio");
        }

        SessionWatchdogResponse watchdog;
        try
        {
            watchdog = await _apiClient.GetSessionWatchdogAsync(
                sessionId,
                _options.WarnBeforeSeconds,
                cancellationToken);
        }
        catch (Exception ex) when (IsMissingSession(ex))
        {
            _logger.LogWarning(ex, "Sesion {SessionId} no encontrada al consultar watchdog", sessionId);
            return new SessionHealthState(
                Healthy: false,
                RecoveryExecuted: false,
                BearerSecondsLeft: 0,
                Note: "Sesion no encontrada en backend. Se reintentara inicializar al enviar turno.");
        }

        var w = watchdog.Watchdog;
        var hasWarnings = w.Warnings.Count > 0 || w.MissingHeaders.Count > 0;
        var unhealthy =
            w.BearerExpired
            || w.RecommendRecapture
            || w.BearerSecondsLeft <= _options.MinHealthySecondsLeft
            || hasWarnings;

        if (!unhealthy)
        {
            return new SessionHealthState(
                Healthy: true,
                RecoveryExecuted: false,
                BearerSecondsLeft: w.BearerSecondsLeft,
                Note: "OK");
        }

        if (!_options.AutoRecover)
        {
            return new SessionHealthState(
                Healthy: false,
                RecoveryExecuted: false,
                BearerSecondsLeft: w.BearerSecondsLeft,
                Note: "Watchdog reporta degradacion y AutoRecover esta desactivado");
        }

        _logger.LogWarning(
            "Watchdog degradado en sesion {SessionId}. expired={Expired}, recommendRecapture={Recommend}, secondsLeft={Seconds}, warnings={Warnings}",
            sessionId,
            w.BearerExpired,
            w.RecommendRecapture,
            w.BearerSecondsLeft,
            string.Join(" | ", w.Warnings));

        await _apiClient.RecoverSessionAsync(
            sessionId,
            new RecoverSessionRequest { RequireBackendApi = false },
            cancellationToken);

        var refreshed = await _apiClient.GetSessionWatchdogAsync(
            sessionId,
            _options.WarnBeforeSeconds,
            cancellationToken);

        var recoveredHealthy =
            !refreshed.Watchdog.BearerExpired
            && refreshed.Watchdog.BearerSecondsLeft > _options.MinHealthySecondsLeft;

        return new SessionHealthState(
            Healthy: recoveredHealthy,
            RecoveryExecuted: true,
            BearerSecondsLeft: refreshed.Watchdog.BearerSecondsLeft,
            Note: recoveredHealthy ? "Recover ejecutado correctamente" : "Recover ejecutado pero sesion aun degradada");
    }

    private static bool LooksLikeMissingFlow(Exception exception)
    {
        var message = exception.Message;
        return message.Contains("no valid flow found", StringComparison.OrdinalIgnoreCase)
            || message.Contains("capture app traffic", StringComparison.OrdinalIgnoreCase)
            || message.Contains("ndjson", StringComparison.OrdinalIgnoreCase);
    }

    private async Task<string?> TryRecoverSessionIdAsync(CancellationToken cancellationToken)
    {
        if (_apiOptions.AutoImportBundleOnEmptySessions)
        {
            var importRequest = TryBuildImportRequest(out var bundlePath, out var reason);
            if (importRequest is not null)
            {
                try
                {
                    _logger.LogInformation("Intentando importar sesion desde bundle: {BundlePath}", bundlePath);
                    var imported = await _apiClient.ImportSessionBundleAsync(importRequest, cancellationToken);
                    var importedSessionId = imported.ResolveSessionId();
                    if (!string.IsNullOrWhiteSpace(importedSessionId))
                    {
                        return importedSessionId;
                    }

                    var sessionsAfterImport = await _apiClient.ListSessionsAsync(cancellationToken);
                    importedSessionId = sessionsAfterImport.Sessions.FirstOrDefault();
                    if (!string.IsNullOrWhiteSpace(importedSessionId))
                    {
                        return importedSessionId;
                    }

                    _logger.LogWarning("/sessions/import respondio OK pero no quedo una sesion activa.");
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "Fallo importando bundle de sesion. Se intentara bootstrap.");
                }
            }
            else if (!string.IsNullOrWhiteSpace(reason))
            {
                _logger.LogInformation("Import de bundle omitido: {Reason}", reason);
            }
        }

        try
        {
            var bootstrap = await _apiClient.BootstrapSessionAsync(
                new BootstrapSessionRequest
                {
                    CaptureFile = ResolveBootstrapCaptureFile(),
                },
                cancellationToken);

            var sessionId = bootstrap.ResolveSessionId();
            if (!string.IsNullOrWhiteSpace(sessionId))
            {
                return sessionId;
            }
        }
        catch (Exception ex) when (LooksLikeMissingFlow(ex))
        {
            _logger.LogWarning(ex, "Bootstrap rechazo por falta de flow NDJSON valido");
        }

        var fallback = await _apiClient.ListSessionsAsync(cancellationToken);
        return fallback.Sessions.FirstOrDefault();
    }

    private ImportBundleRequest? TryBuildImportRequest(out string? resolvedBundlePath, out string? reason)
    {
        resolvedBundlePath = null;
        reason = null;

        var configuredPath = _apiOptions.SessionBundlePath?.Trim();
        if (string.IsNullOrWhiteSpace(configuredPath))
        {
            reason = "Api.SessionBundlePath esta vacio.";
            return null;
        }

        resolvedBundlePath = Path.IsPathRooted(configuredPath)
            ? configuredPath
            : Path.Combine(AppContext.BaseDirectory, configuredPath);

        if (!File.Exists(resolvedBundlePath))
        {
            reason = $"No existe el bundle configurado: {resolvedBundlePath}";
            return null;
        }

        try
        {
            var bundleJson = File.ReadAllText(resolvedBundlePath);
            using var document = JsonDocument.Parse(bundleJson);

            if (document.RootElement.ValueKind != JsonValueKind.Object)
            {
                reason = "El bundle de sesion debe ser un objeto JSON.";
                return null;
            }

            return new ImportBundleRequest
            {
                Bundle = document.RootElement.Clone(),
                StrictCheck = _apiOptions.SessionImportStrictCheck,
            };
        }
        catch (Exception ex)
        {
            reason = $"No se pudo leer/parsing el bundle: {ex.Message}";
            return null;
        }
    }

    private string ResolveBootstrapCaptureFile()
    {
        var capture = _apiOptions.BootstrapCaptureFile?.Trim();
        return string.IsNullOrWhiteSpace(capture) ? "capture.ndjson" : capture;
    }

    private static bool IsMissingSession(Exception exception)
    {
        if (exception is ApiRequestException apiEx)
        {
            if (apiEx.StatusCode == 404)
            {
                return true;
            }

            return apiEx.Body.Contains("session not found", StringComparison.OrdinalIgnoreCase)
                || apiEx.Body.Contains("session", StringComparison.OrdinalIgnoreCase)
                   && apiEx.Body.Contains("not found", StringComparison.OrdinalIgnoreCase);
        }

        var message = exception.Message;
        return message.Contains("session not found", StringComparison.OrdinalIgnoreCase)
            || message.Contains("Status=404", StringComparison.OrdinalIgnoreCase);
    }
}