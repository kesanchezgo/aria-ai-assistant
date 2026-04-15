using NAudio.Wave;

namespace AIAssistant.Core.Audio;

public sealed class AudioTurnDetector
{
    private readonly TurnDetectionOptions _options;

    private readonly List<byte> _turnBuffer = new();

    private AudioFormatSnapshot? _currentFormat;
    private bool _inSpeech;
    private int _accumulatedSilenceMs;
    private int _turnDurationMs;

    public AudioTurnDetector(TurnDetectionOptions options)
    {
        _options = options;
    }

    public DetectedAudioTurn? Process(AudioChunk chunk)
    {
        if (chunk.Source != _options.TargetSource || chunk.BytesRecorded <= 0)
        {
            return null;
        }

        var format = new AudioFormatSnapshot(chunk.SampleRate, chunk.Channels, chunk.BitsPerSample, chunk.IsFloat);
        if (_inSpeech && _currentFormat is not null && !_currentFormat.Equals(format))
        {
            var closedByFormatSwitch = TryCloseTurn(chunk.Source);
            ResetState();

            if (ComputeDb(chunk) >= _options.SpeechDbThreshold)
            {
                StartTurn(format);
                AppendChunk(chunk);
            }

            return closedByFormatSwitch;
        }

        var db = ComputeDb(chunk);
        var hasSpeech = db >= _options.SpeechDbThreshold;

        if (!_inSpeech)
        {
            if (!hasSpeech)
            {
                return null;
            }

            StartTurn(format);
        }

        AppendChunk(chunk);

        if (hasSpeech)
        {
            _accumulatedSilenceMs = 0;
        }
        else
        {
            _accumulatedSilenceMs += chunk.DurationMs;
        }

        _turnDurationMs += chunk.DurationMs;

        if (_accumulatedSilenceMs >= _options.SilenceToCloseMs
            || _turnDurationMs >= _options.MaxTurnSeconds * 1000)
        {
            var closed = TryCloseTurn(chunk.Source);
            ResetState();
            return closed;
        }

        return null;
    }

    public void Reset()
    {
        ResetState();
    }

    private void StartTurn(AudioFormatSnapshot format)
    {
        _currentFormat = format;
        _inSpeech = true;
        _turnBuffer.Clear();
        _accumulatedSilenceMs = 0;
        _turnDurationMs = 0;
    }

    private void AppendChunk(AudioChunk chunk)
    {
        if (chunk.BytesRecorded <= 0)
        {
            return;
        }

        _turnBuffer.AddRange(chunk.Buffer.AsSpan(0, chunk.BytesRecorded).ToArray());
    }

    private DetectedAudioTurn? TryCloseTurn(AudioInputSource source)
    {
        if (_currentFormat is null || _turnBuffer.Count == 0)
        {
            return null;
        }

        if (_turnDurationMs < _options.MinTurnDurationMs)
        {
            return null;
        }

        var waveBytes = ToWaveBytes(_turnBuffer.ToArray(), _currentFormat);
        return new DetectedAudioTurn(source, waveBytes, _turnDurationMs, DateTimeOffset.Now);
    }

    private void ResetState()
    {
        _inSpeech = false;
        _currentFormat = null;
        _turnBuffer.Clear();
        _accumulatedSilenceMs = 0;
        _turnDurationMs = 0;
    }

    private static byte[] ToWaveBytes(byte[] rawAudio, AudioFormatSnapshot format)
    {
        WaveFormat waveFormat = format.IsFloat
            ? WaveFormat.CreateIeeeFloatWaveFormat(format.SampleRate, format.Channels)
            : new WaveFormat(format.SampleRate, format.BitsPerSample, format.Channels);

        using var stream = new MemoryStream();
        using (var writer = new WaveFileWriter(stream, waveFormat))
        {
            writer.Write(rawAudio, 0, rawAudio.Length);
        }

        return stream.ToArray();
    }

    private static double ComputeDb(AudioChunk chunk)
    {
        var buffer = chunk.Buffer;
        var bytesRecorded = chunk.BytesRecorded;

        if (bytesRecorded <= 0)
        {
            return -100.0;
        }

        if (chunk.IsFloat && chunk.BitsPerSample == 32)
        {
            double sumSquares = 0;
            var sampleCount = bytesRecorded / 4;
            if (sampleCount <= 0)
            {
                return -100.0;
            }

            for (var i = 0; i + 3 < bytesRecorded; i += 4)
            {
                var sample = BitConverter.ToSingle(buffer, i);
                sumSquares += sample * sample;
            }

            var rms = Math.Sqrt(sumSquares / sampleCount);
            return 20.0 * Math.Log10(Math.Max(rms, 1e-6));
        }

        if (chunk.BitsPerSample == 16)
        {
            double sumSquares = 0;
            var sampleCount = bytesRecorded / 2;
            if (sampleCount <= 0)
            {
                return -100.0;
            }

            for (var i = 0; i + 1 < bytesRecorded; i += 2)
            {
                short sample = BitConverter.ToInt16(buffer, i);
                var normalized = sample / 32768.0;
                sumSquares += normalized * normalized;
            }

            var rms = Math.Sqrt(sumSquares / sampleCount);
            return 20.0 * Math.Log10(Math.Max(rms, 1e-6));
        }

        var average = 0.0;
        for (var i = 0; i < bytesRecorded; i++)
        {
            average += Math.Abs(buffer[i] - 128) / 128.0;
        }

        average /= bytesRecorded;
        return 20.0 * Math.Log10(Math.Max(average, 1e-6));
    }

    private sealed record AudioFormatSnapshot(int SampleRate, int Channels, int BitsPerSample, bool IsFloat);
}