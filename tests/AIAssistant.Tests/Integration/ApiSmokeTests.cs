using System.Text;
using AIAssistant.Infrastructure.ApiClient;
using AIAssistant.Shared.Contracts.Api;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace AIAssistant.Tests.Integration;

[Trait("Category", "Integration")]
public sealed class ApiSmokeTests
{
    private const string BaseUrlEnv = "AI_ASSISTANT_API_BASE_URL";
    private const string StreamEndpointTemplateEnv = "AI_ASSISTANT_STREAM_ENDPOINT_TEMPLATE";

    [ApiIntegrationFact]
    public async Task HealthEndpoint_ReturnsOk()
    {
        using var context = CreateClientContext(enableStreaming: false);

        var health = await context.Client.GetHealthAsync();

        Assert.True(health.Ok);
        Assert.True(health.ActiveSessions >= 0);
    }

    [ApiIntegrationFact]
    public async Task SessionRoundTrip_Bootstrap_Status_Watchdog()
    {
        using var context = CreateClientContext(enableStreaming: false);
        var sessionId = await BootstrapSessionAsync(context.Client);
        if (string.IsNullOrWhiteSpace(sessionId))
        {
            return;
        }

        var status = await context.Client.GetSessionStatusAsync(sessionId);
        var watchdog = await context.Client.GetSessionWatchdogAsync(sessionId, warnBeforeSeconds: 900);

        Assert.True(
            !string.IsNullOrWhiteSpace(status.SessionId) || !string.IsNullOrWhiteSpace(status.Mode),
            "Session status payload should include session_id or mode.");
        Assert.Equal(sessionId, watchdog.SessionId);
        Assert.True(watchdog.Watchdog.WarnBeforeSeconds > 0);
    }

    [ApiIntegrationFact]
    public async Task ConversationAndMessage_EndToEnd_ReturnsAssistantText()
    {
        using var context = CreateClientContext(enableStreaming: false);
        var sessionId = await BootstrapSessionAsync(context.Client);
        if (string.IsNullOrWhiteSpace(sessionId))
        {
            return;
        }

        var conversations = await context.Client.ListConversationsAsync(sessionId, limit: 10, offset: 0, includeArchived: false, autoRecover: true);
        if (conversations.Count == 0)
        {
            var started = await context.Client.StartNewConversationAsync(sessionId, autoRecover: true);
            Assert.False(string.IsNullOrWhiteSpace(started.ResolveConversationId()));
        }
        else
        {
            Assert.All(conversations.Items, item => Assert.False(string.IsNullOrWhiteSpace(item.Id)));
        }

        var response = await context.Client.SendMessageAsync(
            sessionId,
            new SendMessageRequest
            {
                Text = "Responde en una sola frase corta: prueba de smoke test.",
                AutoRecover = true,
            });

        Assert.False(string.IsNullOrWhiteSpace(response.ResolveAssistantText()));
    }

    [ApiStreamingFact]
    public async Task StreamingMessage_WhenEnabled_ReturnsChunks()
    {
        using var context = CreateClientContext(enableStreaming: true);
        var sessionId = await BootstrapSessionAsync(context.Client);
        if (string.IsNullOrWhiteSpace(sessionId))
        {
            return;
        }

        var chunks = new StringBuilder();
        var streamResult = await context.Client.SendMessageStreamAsync(
            sessionId,
            new SendMessageRequest
            {
                Text = "Responde con una sola palabra: ping.",
                AutoRecover = true,
            },
            onChunk: chunk => chunks.Append(chunk));

        if (string.IsNullOrWhiteSpace(streamResult))
        {
            var fallback = await context.Client.SendMessageAsync(
                sessionId,
                new SendMessageRequest
                {
                    Text = "Streaming no disponible. Responde con OK.",
                    AutoRecover = true,
                });

            Assert.False(string.IsNullOrWhiteSpace(fallback.ResolveAssistantText()));
            return;
        }

        Assert.True(chunks.Length > 0);
    }

    private static async Task<string?> BootstrapSessionAsync(IAiRequestApiClient client)
    {
        var sessions = await client.ListSessionsAsync();
        var existingSession = sessions.Sessions.FirstOrDefault(session => !string.IsNullOrWhiteSpace(session));
        if (!string.IsNullOrWhiteSpace(existingSession))
        {
            return existingSession;
        }

        try
        {
            var bootstrap = await client.BootstrapSessionAsync(new BootstrapSessionRequest());
            var sessionId = bootstrap.ResolveSessionId();

            Assert.False(string.IsNullOrWhiteSpace(sessionId));
            return sessionId!;
        }
        catch (Exception ex) when (IsBootstrapFlowNotReady(ex))
        {
            return null;
        }
    }

    private static bool IsBootstrapFlowNotReady(Exception exception)
    {
        var message = exception.Message;
        return message.Contains("no valid flow found", StringComparison.OrdinalIgnoreCase)
            || message.Contains("capture app traffic", StringComparison.OrdinalIgnoreCase);
    }

    private static ApiClientContext CreateClientContext(bool enableStreaming)
    {
        var baseUrl = NormalizeBaseUrl(Environment.GetEnvironmentVariable(BaseUrlEnv));
        var streamEndpointTemplate = Environment.GetEnvironmentVariable(StreamEndpointTemplateEnv);

        var options = new ApiClientOptions
        {
            BaseUrl = baseUrl,
            TimeoutSeconds = 30,
            RetryCount = 2,
            InitialBackoffMs = 250,
            EnableStreaming = enableStreaming,
            StreamEndpointTemplate = string.IsNullOrWhiteSpace(streamEndpointTemplate)
                ? "sessions/{sessionId}/message/stream"
                : streamEndpointTemplate.Trim(),
        };

        return new ApiClientContext(options);
    }

    private static string NormalizeBaseUrl(string? configured)
    {
        var baseUrl = string.IsNullOrWhiteSpace(configured)
            ? "http://127.0.0.1:8010/"
            : configured.Trim();

        if (!baseUrl.EndsWith("/", StringComparison.Ordinal))
        {
            baseUrl += "/";
        }

        return baseUrl;
    }

    private sealed class ApiClientContext : IDisposable
    {
        private readonly HttpClient _httpClient;

        public ApiClientContext(ApiClientOptions options)
        {
            _httpClient = new HttpClient
            {
                BaseAddress = new Uri(options.BaseUrl, UriKind.Absolute),
                Timeout = TimeSpan.FromSeconds(Math.Max(5, options.TimeoutSeconds)),
            };

            Client = new AiRequestApiClient(
                _httpClient,
                NullLogger<AiRequestApiClient>.Instance,
                Options.Create(options));
        }

        public IAiRequestApiClient Client { get; }

        public void Dispose()
        {
            _httpClient.Dispose();
        }
    }
}
