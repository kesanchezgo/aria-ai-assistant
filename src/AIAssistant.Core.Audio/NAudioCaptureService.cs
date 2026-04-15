using Microsoft.Extensions.Logging;
using NAudio.Wave;

namespace AIAssistant.Core.Audio;

public sealed class NAudioCaptureService : IAudioCaptureService, IDisposable
{
    private readonly ILogger<NAudioCaptureService> _logger;

    private readonly object _gate = new();

    private WasapiLoopbackCapture? _loopbackCapture;
    private WaveInEvent? _microphoneCapture;

    public NAudioCaptureService(ILogger<NAudioCaptureService> logger)
    {
        _logger = logger;
    }

    public event EventHandler<AudioChunk>? ChunkCaptured;

    public bool IsRunning { get; private set; }

    public Task StartAsync(bool enableMicrophone, CancellationToken cancellationToken = default)
    {
        lock (_gate)
        {
            if (IsRunning)
            {
                return Task.CompletedTask;
            }

            _loopbackCapture = new WasapiLoopbackCapture();
            _loopbackCapture.DataAvailable += OnLoopbackDataAvailable;
            _loopbackCapture.RecordingStopped += OnRecordingStopped;
            _loopbackCapture.StartRecording();

            if (enableMicrophone)
            {
                _microphoneCapture = new WaveInEvent
                {
                    WaveFormat = new WaveFormat(16000, 16, 1),
                    BufferMilliseconds = 100,
                };
                _microphoneCapture.DataAvailable += OnMicrophoneDataAvailable;
                _microphoneCapture.RecordingStopped += OnRecordingStopped;
                _microphoneCapture.StartRecording();
            }

            IsRunning = true;
        }

        _logger.LogInformation(
            "Captura iniciada. Loopback activo. Microfono activo={MicEnabled}",
            enableMicrophone);

        return Task.CompletedTask;
    }

    public Task StopAsync()
    {
        lock (_gate)
        {
            if (!IsRunning)
            {
                return Task.CompletedTask;
            }

            if (_loopbackCapture is not null)
            {
                _loopbackCapture.DataAvailable -= OnLoopbackDataAvailable;
                _loopbackCapture.RecordingStopped -= OnRecordingStopped;
                _loopbackCapture.StopRecording();
                _loopbackCapture.Dispose();
                _loopbackCapture = null;
            }

            if (_microphoneCapture is not null)
            {
                _microphoneCapture.DataAvailable -= OnMicrophoneDataAvailable;
                _microphoneCapture.RecordingStopped -= OnRecordingStopped;
                _microphoneCapture.StopRecording();
                _microphoneCapture.Dispose();
                _microphoneCapture = null;
            }

            IsRunning = false;
        }

        _logger.LogInformation("Captura detenida.");
        return Task.CompletedTask;
    }

    public void Dispose()
    {
        _ = StopAsync();
    }

    private void OnLoopbackDataAvailable(object? sender, WaveInEventArgs args)
    {
        if (_loopbackCapture is null)
        {
            return;
        }

        PublishChunk(AudioInputSource.SystemLoopback, _loopbackCapture.WaveFormat, args.Buffer, args.BytesRecorded);
    }

    private void OnMicrophoneDataAvailable(object? sender, WaveInEventArgs args)
    {
        if (_microphoneCapture is null)
        {
            return;
        }

        PublishChunk(AudioInputSource.Microphone, _microphoneCapture.WaveFormat, args.Buffer, args.BytesRecorded);
    }

    private void OnRecordingStopped(object? sender, StoppedEventArgs args)
    {
        if (args.Exception is not null)
        {
            _logger.LogError(args.Exception, "Error de captura de audio");
        }
    }

    private void PublishChunk(AudioInputSource source, WaveFormat format, byte[] inputBuffer, int bytesRecorded)
    {
        if (bytesRecorded <= 0)
        {
            return;
        }

        var copy = new byte[bytesRecorded];
        Buffer.BlockCopy(inputBuffer, 0, copy, 0, bytesRecorded);

        var durationMs = CalculateDurationMs(bytesRecorded, format.AverageBytesPerSecond);

        ChunkCaptured?.Invoke(
            this,
            new AudioChunk(
                Source: source,
                Buffer: copy,
                BytesRecorded: bytesRecorded,
                SampleRate: format.SampleRate,
                Channels: format.Channels,
                BitsPerSample: format.BitsPerSample,
                IsFloat: format.Encoding == WaveFormatEncoding.IeeeFloat,
                DurationMs: durationMs,
                Timestamp: DateTimeOffset.Now));
    }

    private static int CalculateDurationMs(int bytesRecorded, int averageBytesPerSecond)
    {
        if (averageBytesPerSecond <= 0)
        {
            return 0;
        }

        var duration = (int)Math.Round((bytesRecorded / (double)averageBytesPerSecond) * 1000.0);
        return Math.Max(duration, 1);
    }
}