using AIAssistant.Shared.Contracts.Api;

namespace AIAssistant.Core.Session;

public interface ISessionManager
{
    Task<SessionBootstrapResult> EnsureSessionReadyAsync(CancellationToken cancellationToken = default);

    Task<SessionHealthState> EnsureSessionHealthAsync(
        string sessionId,
        CancellationToken cancellationToken = default);

    Task<SessionWatchdogResponse> RefreshWatchdogAsync(
        string sessionId,
        int warnBeforeSeconds = 900,
        CancellationToken cancellationToken = default);
}