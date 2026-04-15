namespace AIAssistant.ClientApp.Diagnostics;

public sealed class DiagnosticsExportOptions
{
    public const string SectionName = "Diagnostics";

    public string OutputDirectory { get; set; } = string.Empty;
}