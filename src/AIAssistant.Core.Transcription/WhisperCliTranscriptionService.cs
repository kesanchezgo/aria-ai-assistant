using System.Diagnostics;
using System.Text;
using Microsoft.Extensions.Logging;

namespace AIAssistant.Core.Transcription;

public sealed class WhisperCliTranscriptionService : IAudioTranscriptionService
{
    private readonly TranscriptionOptions _options;
    private readonly ILogger<WhisperCliTranscriptionService> _logger;
    private readonly SemaphoreSlim _singleWorker = new(1, 1);

    public WhisperCliTranscriptionService(
        TranscriptionOptions options,
        ILogger<WhisperCliTranscriptionService> logger)
    {
        _options = options;
        _logger = logger;
    }

    public bool IsEnabled => _options.Enabled;

    public async Task<string> TranscribeAsync(byte[] waveBytes, CancellationToken cancellationToken = default)
    {
        if (!_options.Enabled || waveBytes.Length == 0)
        {
            return string.Empty;
        }

        var executablePath = ResolvePath(_options.WhisperExecutablePath);
        if (!File.Exists(executablePath))
        {
            _logger.LogWarning("Whisper executable no encontrado: {Path}", executablePath);
            return string.Empty;
        }

        var modelPath = ResolvePath(_options.WhisperModelPath);
        if (!File.Exists(modelPath))
        {
            _logger.LogWarning("Whisper model no encontrado: {Path}", modelPath);
            return string.Empty;
        }

        var tempDirectory = Path.Combine(Path.GetTempPath(), "AIAssistant", "whisper");
        Directory.CreateDirectory(tempDirectory);

        var jobId = Guid.NewGuid().ToString("N");
        var wavPath = Path.Combine(tempDirectory, $"{jobId}.wav");
        var outputBasePath = Path.Combine(tempDirectory, $"{jobId}_result");
        var outputCandidates = BuildOutputCandidates(outputBasePath, wavPath);

        await File.WriteAllBytesAsync(wavPath, waveBytes, cancellationToken);

        await _singleWorker.WaitAsync(cancellationToken);
        try
        {
            using var process = CreateProcess(executablePath, modelPath, wavPath, outputBasePath);
            process.Start();

            var stdoutTask = process.StandardOutput.ReadToEndAsync(cancellationToken);
            var stderrTask = process.StandardError.ReadToEndAsync(cancellationToken);

            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeoutCts.CancelAfter(TimeSpan.FromSeconds(Math.Max(5, _options.TimeoutSeconds)));

            try
            {
                await process.WaitForExitAsync(timeoutCts.Token);
            }
            catch (OperationCanceledException)
            {
                TryKillProcess(process);
                _logger.LogWarning("Whisper local excedio timeout ({TimeoutSeconds}s)", _options.TimeoutSeconds);
                return string.Empty;
            }

            var stdout = await stdoutTask;
            var stderr = await stderrTask;

            if (process.ExitCode != 0)
            {
                _logger.LogWarning(
                    "Whisper local finalizo con codigo {ExitCode}. STDERR: {Stderr}",
                    process.ExitCode,
                    string.IsNullOrWhiteSpace(stderr) ? "(vacio)" : stderr);
                return string.Empty;
            }

            foreach (var outputPath in outputCandidates)
            {
                if (!File.Exists(outputPath))
                {
                    continue;
                }

                var fileText = await File.ReadAllTextAsync(outputPath, cancellationToken);
                return NormalizeTranscript(fileText);
            }

            return NormalizeTranscript(stdout);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogError(ex, "Error ejecutando Whisper local");
            return string.Empty;
        }
        finally
        {
            _singleWorker.Release();
            TryDeleteFile(wavPath);
            foreach (var outputPath in outputCandidates)
            {
                TryDeleteFile(outputPath);
            }
        }
    }

    private Process CreateProcess(string executablePath, string modelPath, string wavPath, string outputBasePath)
    {
        var startInfo = new ProcessStartInfo
        {
            FileName = executablePath,
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            CreateNoWindow = true,
            WorkingDirectory = Path.GetDirectoryName(executablePath) ?? AppContext.BaseDirectory,
        };

        startInfo.ArgumentList.Add("-m");
        startInfo.ArgumentList.Add(modelPath);
        startInfo.ArgumentList.Add("-f");
        startInfo.ArgumentList.Add(wavPath);
        startInfo.ArgumentList.Add("-otxt");
        startInfo.ArgumentList.Add("-of");
        startInfo.ArgumentList.Add(outputBasePath);

        // Reduce alucinaciones de etiquetas no verbales como [music].
        startInfo.ArgumentList.Add("-nt");
        startInfo.ArgumentList.Add("-sns");
        startInfo.ArgumentList.Add("-nth");
        startInfo.ArgumentList.Add("0.72");

        var language = _options.Language?.Trim();
        if (!string.IsNullOrWhiteSpace(language))
        {
            startInfo.ArgumentList.Add("-l");
            startInfo.ArgumentList.Add(language);
        }

        var threads = Math.Clamp(_options.WhisperThreads, 1, Math.Max(1, Environment.ProcessorCount));
        startInfo.ArgumentList.Add("-t");
        startInfo.ArgumentList.Add(threads.ToString(System.Globalization.CultureInfo.InvariantCulture));

        return new Process
        {
            StartInfo = startInfo,
            EnableRaisingEvents = false,
        };
    }

    private static string ResolvePath(string? path)
    {
        if (string.IsNullOrWhiteSpace(path))
        {
            return string.Empty;
        }

        var cleanPath = path.Trim();
        if (Path.IsPathRooted(cleanPath))
        {
            return cleanPath;
        }

        return Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, cleanPath));
    }

    private static string[] BuildOutputCandidates(string outputBasePath, string wavPath)
    {
        return
        [
            outputBasePath + ".txt",
            wavPath + ".txt",
            Path.ChangeExtension(wavPath, ".txt"),
        ];
    }

    private static string NormalizeTranscript(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return string.Empty;
        }

        var lines = raw
            .Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries)
            .Select(static line => line.Trim())
            .Where(static line => !string.IsNullOrWhiteSpace(line));

        var builder = new StringBuilder();

        foreach (var line in lines)
        {
            var cleaned = RemoveTimestampPrefix(line);
            if (string.IsNullOrWhiteSpace(cleaned))
            {
                continue;
            }

            if (builder.Length > 0)
            {
                builder.Append(' ');
            }

            builder.Append(cleaned);
        }

        return builder.ToString().Trim();
    }

    private static string RemoveTimestampPrefix(string line)
    {
        if (!line.StartsWith("[", StringComparison.Ordinal))
        {
            return line;
        }

        var closeIndex = line.IndexOf(']');
        if (closeIndex <= 0 || closeIndex >= line.Length - 1)
        {
            return line;
        }

        return line[(closeIndex + 1)..].Trim();
    }

    private static void TryKillProcess(Process process)
    {
        try
        {
            if (!process.HasExited)
            {
                process.Kill(entireProcessTree: true);
            }
        }
        catch
        {
            // Ignoramos fallos al terminar el proceso externo.
        }
    }

    private static void TryDeleteFile(string? path)
    {
        if (string.IsNullOrWhiteSpace(path) || !File.Exists(path))
        {
            return;
        }

        try
        {
            File.Delete(path);
        }
        catch
        {
            // Ignoramos fallos de limpieza para no cortar el flujo principal.
        }
    }
}
