namespace AIAssistant.Core.Session;

public sealed record SessionHealthState(
    bool Healthy,
    bool RecoveryExecuted,
    long BearerSecondsLeft,
    string Note);