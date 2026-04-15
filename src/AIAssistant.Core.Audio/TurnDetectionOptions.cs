namespace AIAssistant.Core.Audio;

public sealed class TurnDetectionOptions
{
    public const string SectionName = "Audio";

    public int SilenceToCloseMs { get; set; } = 900;

    public int MaxTurnSeconds { get; set; } = 25;

    public double SpeechDbThreshold { get; set; } = -38.0;

    public int MinTurnDurationMs { get; set; } = 600;

    public AudioInputSource TargetSource { get; set; } = AudioInputSource.SystemLoopback;
}