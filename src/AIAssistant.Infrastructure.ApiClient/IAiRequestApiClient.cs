using AIAssistant.Shared.Contracts.Api;

namespace AIAssistant.Infrastructure.ApiClient;

public interface IAiRequestApiClient
{
    Task<HealthResponse> GetHealthAsync(CancellationToken cancellationToken = default);

    Task<SessionsResponse> ListSessionsAsync(CancellationToken cancellationToken = default);

    Task<DynamicApiResponse> BootstrapSessionAsync(
        BootstrapSessionRequest request,
        CancellationToken cancellationToken = default);

    Task<DynamicApiResponse> ImportSessionBundleAsync(
        ImportBundleRequest request,
        CancellationToken cancellationToken = default);

    Task<SessionStatusResponse> GetSessionStatusAsync(
        string sessionId,
        CancellationToken cancellationToken = default);

    Task<SessionWatchdogResponse> GetSessionWatchdogAsync(
        string sessionId,
        int warnBeforeSeconds = 900,
        CancellationToken cancellationToken = default);

    Task<DynamicApiResponse> RecoverSessionAsync(
        string sessionId,
        RecoverSessionRequest request,
        CancellationToken cancellationToken = default);

    Task<ConversationsResponse> ListConversationsAsync(
        string sessionId,
        int limit = 20,
        int offset = 0,
        bool includeArchived = false,
        bool autoRecover = true,
        CancellationToken cancellationToken = default);

    Task<DynamicApiResponse> StartNewConversationAsync(
        string sessionId,
        bool autoRecover = true,
        CancellationToken cancellationToken = default);

    Task<SendMessageResponse> SendMessageAsync(
        string sessionId,
        SendMessageRequest request,
        CancellationToken cancellationToken = default);

    Task<string?> SendMessageStreamAsync(
        string sessionId,
        SendMessageRequest request,
        Action<string> onChunk,
        CancellationToken cancellationToken = default);
}