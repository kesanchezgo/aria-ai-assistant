using System.Text.Json.Serialization;
using System.Text.Json;

namespace AIAssistant.Shared.Contracts.Api;

public sealed record BootstrapSessionRequest
{
    [JsonPropertyName("capture_file")]
    public string CaptureFile { get; init; } = "capture.ndjson";

    [JsonPropertyName("refresh_auth")]
    public bool RefreshAuth { get; init; }

    [JsonPropertyName("refresh_sentinel")]
    public bool RefreshSentinel { get; init; } = true;

    [JsonPropertyName("refresh_conduit")]
    public bool RefreshConduit { get; init; } = true;

    [JsonPropertyName("allow_mode_fallback")]
    public bool AllowModeFallback { get; init; } = true;

    [JsonPropertyName("debug")]
    public bool Debug { get; init; }

    [JsonPropertyName("force_anon")]
    public bool ForceAnon { get; init; }

    [JsonPropertyName("strict_check")]
    public bool StrictCheck { get; init; } = true;
}

public sealed record RecoverSessionRequest
{
    [JsonPropertyName("require_backend_api")]
    public bool RequireBackendApi { get; init; }
}

public sealed record ImportBundleRequest
{
    [JsonPropertyName("bundle")]
    public JsonElement Bundle { get; init; }

    [JsonPropertyName("strict_check")]
    public bool StrictCheck { get; init; } = true;
}

public sealed record SendMessageRequest
{
    [JsonPropertyName("text")]
    public string Text { get; init; } = string.Empty;

    [JsonPropertyName("auto_recover")]
    public bool AutoRecover { get; init; } = true;
}