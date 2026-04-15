using Microsoft.Extensions.Logging;

namespace AIAssistant.Core.Transcription;

public sealed class SwitchableTranscriptionService : IAudioTranscriptionService
{
    private readonly TranscriptionOptions _options;
    private readonly OpenAiCompatibleTranscriptionService _openAiService;
    private readonly WhisperCliTranscriptionService _whisperService;
    private readonly ILogger<SwitchableTranscriptionService> _logger;

    public SwitchableTranscriptionService(
        TranscriptionOptions options,
        OpenAiCompatibleTranscriptionService openAiService,
        WhisperCliTranscriptionService whisperService,
        ILogger<SwitchableTranscriptionService> logger)
    {
        _options = options;
        _openAiService = openAiService;
        _whisperService = whisperService;
        _logger = logger;
    }

    public bool IsEnabled => _options.Enabled;

    public Task<string> TranscribeAsync(byte[] waveBytes, CancellationToken cancellationToken = default)
    {
        if (!_options.Enabled)
        {
            return Task.FromResult(string.Empty);
        }

        var engine = TranscriptionOptions.NormalizeEngine(_options.Engine);
        if (string.Equals(engine, TranscriptionOptions.EngineOpenAiCompatible, StringComparison.Ordinal))
        {
            _logger.LogDebug("STT engine activo: OpenAiCompatible");
            return _openAiService.TranscribeAsync(waveBytes, cancellationToken);
        }

        _logger.LogDebug("STT engine activo: WhisperLocal");
        return _whisperService.TranscribeAsync(waveBytes, cancellationToken);
    }
}
