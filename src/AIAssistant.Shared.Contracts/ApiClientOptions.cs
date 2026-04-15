namespace AIAssistant.Shared.Contracts.Api;

public sealed class ApiClientOptions
{
    public const string SectionName = "Api";

    public string BaseUrl { get; set; } = "http://127.0.0.1:8010/";

    public int TimeoutSeconds { get; set; } = 20;

    public int RetryCount { get; set; } = 2;

    public int InitialBackoffMs { get; set; } = 250;

    public bool EnableStreaming { get; set; }

    public string StreamEndpointTemplate { get; set; } = "sessions/{sessionId}/message/stream";

    public bool AutoImportBundleOnEmptySessions { get; set; } = true;

    public string SessionBundlePath { get; set; } = string.Empty;

    public bool SessionImportStrictCheck { get; set; } = true;

    public string BootstrapCaptureFile { get; set; } = "capture.ndjson";
}