using AIAssistant.Shared.Contracts.Diagnostics;

namespace AIAssistant.ClientApp.Diagnostics;

public interface IDiagnosticsExportService
{
    Task<string> ExportJsonAsync(IReadOnlyList<LatencySample> samples, CancellationToken cancellationToken = default);

    Task<string> ExportCsvAsync(IReadOnlyList<LatencySample> samples, CancellationToken cancellationToken = default);
}