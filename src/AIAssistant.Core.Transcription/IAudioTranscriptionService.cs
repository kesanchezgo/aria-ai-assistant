namespace AIAssistant.Core.Transcription;

public interface IAudioTranscriptionService
{
    bool IsEnabled { get; }

    Task<string> TranscribeAsync(byte[] waveBytes, CancellationToken cancellationToken = default);
}