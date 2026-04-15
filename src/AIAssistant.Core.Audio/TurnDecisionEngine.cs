namespace AIAssistant.Core.Audio;

public sealed class TurnDecisionEngine
{
    private readonly TurnDetectionOptions _options;

    public TurnDecisionEngine(TurnDetectionOptions options)
    {
        _options = options;
    }

    public bool ShouldCloseTurn(int accumulatedSilenceMs, string currentTranscript)
    {
        _ = currentTranscript;
        return accumulatedSilenceMs >= _options.SilenceToCloseMs;
    }
}