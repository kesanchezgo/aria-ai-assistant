using System.Globalization;
using System.IO;
using System.Text;
using System.Text.Json;
using AIAssistant.Shared.Contracts.Diagnostics;

namespace AIAssistant.ClientApp.Diagnostics;

public sealed class DiagnosticsExportService : IDiagnosticsExportService
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
    };

    private readonly DiagnosticsExportOptions _options;

    public DiagnosticsExportService(DiagnosticsExportOptions options)
    {
        _options = options;
    }

    public async Task<string> ExportJsonAsync(IReadOnlyList<LatencySample> samples, CancellationToken cancellationToken = default)
    {
        var directory = EnsureOutputDirectory();
        var filePath = Path.Combine(directory, $"latency_{DateTime.Now:yyyyMMdd_HHmmss}.json");

        await using var stream = File.Create(filePath);
        await JsonSerializer.SerializeAsync(stream, samples, JsonOptions, cancellationToken);
        return filePath;
    }

    public async Task<string> ExportCsvAsync(IReadOnlyList<LatencySample> samples, CancellationToken cancellationToken = default)
    {
        var directory = EnsureOutputDirectory();
        var filePath = Path.Combine(directory, $"latency_{DateTime.Now:yyyyMMdd_HHmmss}.csv");

        var sb = new StringBuilder();
        sb.AppendLine("capturedAt,source,sttMs,apiMs,renderMs,totalMs,audioTurnMs");

        foreach (var sample in samples)
        {
            sb.Append(sample.CapturedAt.ToString("O", CultureInfo.InvariantCulture)).Append(',');
            sb.Append(Escape(sample.Source)).Append(',');
            sb.Append(sample.SttMs.ToString("0.###", CultureInfo.InvariantCulture)).Append(',');
            sb.Append(sample.ApiMs.ToString("0.###", CultureInfo.InvariantCulture)).Append(',');
            sb.Append(sample.RenderMs.ToString("0.###", CultureInfo.InvariantCulture)).Append(',');
            sb.Append(sample.TotalMs.ToString("0.###", CultureInfo.InvariantCulture)).Append(',');
            sb.Append(sample.AudioTurnMs.ToString(CultureInfo.InvariantCulture));
            sb.AppendLine();
        }

        await File.WriteAllTextAsync(filePath, sb.ToString(), cancellationToken);
        return filePath;
    }

    private string EnsureOutputDirectory()
    {
        var configured = _options.OutputDirectory;
        string directory;

        if (string.IsNullOrWhiteSpace(configured))
        {
            directory = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "AIAssistant",
                "diagnostics");
        }
        else
        {
            directory = configured.Trim();
        }

        Directory.CreateDirectory(directory);
        return directory;
    }

    private static string Escape(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return string.Empty;
        }

        return value.Replace(",", ";", StringComparison.Ordinal);
    }
}