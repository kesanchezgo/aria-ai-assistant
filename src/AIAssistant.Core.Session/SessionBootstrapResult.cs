using AIAssistant.Shared.Contracts.Api;

namespace AIAssistant.Core.Session;

public sealed record SessionBootstrapResult(
    string SessionId,
    SessionStatusResponse Status,
    SessionWatchdogResponse Watchdog);