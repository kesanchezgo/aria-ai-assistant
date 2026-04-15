namespace AIAssistant.Core.Audio;

public interface IAudioCaptureService
{
    event EventHandler<AudioChunk>? ChunkCaptured;

    bool IsRunning { get; }

    Task StartAsync(bool enableMicrophone, CancellationToken cancellationToken = default);

    Task StopAsync();
}