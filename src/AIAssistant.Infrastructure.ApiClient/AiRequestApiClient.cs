using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using AIAssistant.Shared.Contracts.Api;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace AIAssistant.Infrastructure.ApiClient;

public sealed class AiRequestApiClient : IAiRequestApiClient
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
    };

    private readonly HttpClient _httpClient;
    private readonly ILogger<AiRequestApiClient> _logger;
    private readonly ApiClientOptions _options;

    public AiRequestApiClient(
        HttpClient httpClient,
        ILogger<AiRequestApiClient> logger,
        IOptions<ApiClientOptions> options)
    {
        _httpClient = httpClient;
        _logger = logger;
        _options = options.Value;
    }

    public Task<HealthResponse> GetHealthAsync(CancellationToken cancellationToken = default)
    {
        return GetAsync<HealthResponse>("health", cancellationToken);
    }

    public Task<SessionsResponse> ListSessionsAsync(CancellationToken cancellationToken = default)
    {
        return GetAsync<SessionsResponse>("sessions", cancellationToken);
    }

    public Task<DynamicApiResponse> BootstrapSessionAsync(
        BootstrapSessionRequest request,
        CancellationToken cancellationToken = default)
    {
        return PostAsync<BootstrapSessionRequest, DynamicApiResponse>("sessions/bootstrap", request, cancellationToken);
    }

    public Task<DynamicApiResponse> ImportSessionBundleAsync(
        ImportBundleRequest request,
        CancellationToken cancellationToken = default)
    {
        return PostAsync<ImportBundleRequest, DynamicApiResponse>("sessions/import", request, cancellationToken);
    }

    public Task<SessionStatusResponse> GetSessionStatusAsync(
        string sessionId,
        CancellationToken cancellationToken = default)
    {
        return GetAsync<SessionStatusResponse>($"sessions/{Escape(sessionId)}/status", cancellationToken);
    }

    public Task<SessionWatchdogResponse> GetSessionWatchdogAsync(
        string sessionId,
        int warnBeforeSeconds = 900,
        CancellationToken cancellationToken = default)
    {
        var path = $"sessions/{Escape(sessionId)}/watchdog?warn_before_seconds={warnBeforeSeconds}";
        return GetAsync<SessionWatchdogResponse>(path, cancellationToken);
    }

    public Task<DynamicApiResponse> RecoverSessionAsync(
        string sessionId,
        RecoverSessionRequest request,
        CancellationToken cancellationToken = default)
    {
        return PostAsync<RecoverSessionRequest, DynamicApiResponse>(
            $"sessions/{Escape(sessionId)}/recover",
            request,
            cancellationToken);
    }

    public Task<ConversationsResponse> ListConversationsAsync(
        string sessionId,
        int limit = 20,
        int offset = 0,
        bool includeArchived = false,
        bool autoRecover = true,
        CancellationToken cancellationToken = default)
    {
        var path = new StringBuilder();
        path.Append($"sessions/{Escape(sessionId)}/conversations?");
        path.Append($"limit={limit}&offset={offset}");
        path.Append($"&include_archived={includeArchived.ToString().ToLowerInvariant()}");
        path.Append($"&auto_recover={autoRecover.ToString().ToLowerInvariant()}");
        return GetAsync<ConversationsResponse>(path.ToString(), cancellationToken);
    }

    public Task<DynamicApiResponse> StartNewConversationAsync(
        string sessionId,
        bool autoRecover = true,
        CancellationToken cancellationToken = default)
    {
        var path = $"sessions/{Escape(sessionId)}/conversation/new?auto_recover={autoRecover.ToString().ToLowerInvariant()}";
        return PostAsync<object, DynamicApiResponse>(path, new { }, cancellationToken);
    }

    public Task<SendMessageResponse> SendMessageAsync(
        string sessionId,
        SendMessageRequest request,
        CancellationToken cancellationToken = default)
    {
        return PostAsync<SendMessageRequest, SendMessageResponse>(
            $"sessions/{Escape(sessionId)}/message",
            request,
            cancellationToken);
    }

    private async Task<TResponse> GetAsync<TResponse>(string relativeUrl, CancellationToken cancellationToken)
    {
        return await ExecuteWithRetryAsync(
            operation: $"GET {relativeUrl}",
            async token =>
            {
                using var response = await _httpClient.GetAsync(relativeUrl, token);
                return await ReadOrThrowAsync<TResponse>(relativeUrl, response, token);
            },
            cancellationToken);
    }

    private async Task<TResponse> PostAsync<TRequest, TResponse>(
        string relativeUrl,
        TRequest request,
        CancellationToken cancellationToken)
    {
        return await ExecuteWithRetryAsync(
            operation: $"POST {relativeUrl}",
            async token =>
            {
                using var response = await _httpClient.PostAsJsonAsync(relativeUrl, request, JsonOptions, token);
                return await ReadOrThrowAsync<TResponse>(relativeUrl, response, token);
            },
            cancellationToken);
    }

    private async Task<TResponse> ReadOrThrowAsync<TResponse>(
        string route,
        HttpResponseMessage response,
        CancellationToken cancellationToken)
    {
        if (!response.IsSuccessStatusCode)
        {
            var errorBody = await response.Content.ReadAsStringAsync(cancellationToken);
            _logger.LogError(
                "Error HTTP en {Route}. Status={StatusCode}, Body={Body}",
                route,
                (int)response.StatusCode,
                errorBody);

            throw new ApiRequestException(
                route,
                (int)response.StatusCode,
                errorBody,
                IsTransientStatusCode(response.StatusCode));
        }

        var payload = await response.Content.ReadFromJsonAsync<TResponse>(JsonOptions, cancellationToken);
        if (payload is null)
        {
            throw new InvalidOperationException($"La respuesta de {route} no contiene JSON valido.");
        }

        return payload;
    }

    private static string Escape(string value)
    {
        return Uri.EscapeDataString(value);
    }

    private async Task<TResponse> ExecuteWithRetryAsync<TResponse>(
        string operation,
        Func<CancellationToken, Task<TResponse>> request,
        CancellationToken cancellationToken)
    {
        var maxAttempts = Math.Max(1, _options.RetryCount + 1);
        var backoffMs = Math.Max(100, _options.InitialBackoffMs);

        for (var attempt = 1; attempt <= maxAttempts; attempt++)
        {
            try
            {
                return await request(cancellationToken);
            }
            catch (Exception ex) when (attempt < maxAttempts && IsTransient(ex, cancellationToken))
            {
                _logger.LogWarning(
                    ex,
                    "Operacion {Operation} fallo en intento {Attempt}/{MaxAttempts}. Reintentando en {BackoffMs}ms",
                    operation,
                    attempt,
                    maxAttempts,
                    backoffMs);

                await Task.Delay(backoffMs, cancellationToken);
                backoffMs = Math.Min(backoffMs * 2, 5000);
            }
        }

        return await request(cancellationToken);
    }

    private static bool IsTransient(Exception exception, CancellationToken cancellationToken)
    {
        if (exception is OperationCanceledException && cancellationToken.IsCancellationRequested)
        {
            return false;
        }

        return exception switch
        {
            ApiRequestException apiEx => apiEx.IsTransient,
            HttpRequestException httpEx =>
                httpEx.StatusCode is null || IsTransientStatusCode(httpEx.StatusCode.Value),
            TaskCanceledException => true,
            TimeoutException => true,
            _ => false,
        };
    }

    private static bool IsTransientStatusCode(System.Net.HttpStatusCode statusCode)
    {
        var code = (int)statusCode;
        return code == 408 || code == 429 || code >= 500;
    }

}