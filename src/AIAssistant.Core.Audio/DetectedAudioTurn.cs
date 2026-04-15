namespace AIAssistant.Core.Audio;

public sealed record DetectedAudioTurn(
    AudioInputSource Source,
    byte[] WaveBytes,
    int DurationMs,
    DateTimeOffset ClosedAt);