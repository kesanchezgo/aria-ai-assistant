namespace AIAssistant.Core.Session;

public sealed class SessionHealthOptions
{
    public const string SectionName = "SessionHealth";

    public int WarnBeforeSeconds { get; set; } = 900;

    public int CheckIntervalSeconds { get; set; } = 45;

    public int MinHealthySecondsLeft { get; set; } = 120;

    public bool AutoRecover { get; set; } = true;
}