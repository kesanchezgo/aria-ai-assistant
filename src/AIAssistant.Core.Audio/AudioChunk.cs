namespace AIAssistant.Core.Audio;

public sealed record AudioChunk(
    AudioInputSource Source,
    byte[] Buffer,
    int BytesRecorded,
    int SampleRate,
    int Channels,
    int BitsPerSample,
    bool IsFloat,
    int DurationMs,
    DateTimeOffset Timestamp);