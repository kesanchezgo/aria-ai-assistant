using System.Text.Json;
using System.Text.Json.Nodes;
using System.IO;
using AIAssistant.Core.Transcription;
using AIAssistant.UI.Overlay;

namespace AIAssistant.ClientApp.Configuration;

public sealed class AppSettingsEditor : IAppSettingsEditor
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
    };

    public string SettingsFilePath { get; } = Path.Combine(AppContext.BaseDirectory, "appsettings.json");

    public AppSettingsSnapshot Load()
    {
        if (!File.Exists(SettingsFilePath))
        {
            return new AppSettingsSnapshot();
        }

        var json = File.ReadAllText(SettingsFilePath);
        var root = JsonNode.Parse(json)?.AsObject() ?? new JsonObject();

        var snapshot = new AppSettingsSnapshot
        {
            AppearanceTheme = ReadString(root, "Appearance", "Theme", "System"),
            ApiBaseUrl = ReadString(root, "Api", "BaseUrl", "http://127.0.0.1:8010/"),
            ApiTimeoutSeconds = ReadInt(root, "Api", "TimeoutSeconds", 20),
            ApiRetryCount = ReadInt(root, "Api", "RetryCount", 2),
            ApiInitialBackoffMs = ReadInt(root, "Api", "InitialBackoffMs", 250),
            ApiEnableStreaming = ReadBool(root, "Api", "EnableStreaming", true),
            ApiStreamEndpointTemplate = ReadString(root, "Api", "StreamEndpointTemplate", "sessions/{sessionId}/message/stream"),
            ApiAutoImportBundleOnEmptySessions = ReadBool(root, "Api", "AutoImportBundleOnEmptySessions", true),
            ApiSessionBundlePath = ReadString(root, "Api", "SessionBundlePath", string.Empty),
            ApiSessionImportStrictCheck = ReadBool(root, "Api", "SessionImportStrictCheck", true),
            ApiBootstrapCaptureFile = ReadString(root, "Api", "BootstrapCaptureFile", "capture.ndjson"),
            OverlayOpacity = ReadDouble(root, "Overlay", "Opacity", 0.9),
            OverlayMessageFontSize = ReadDouble(root, "Overlay", "MessageFontSize", 17),
            OverlayMaxMessages = ReadInt(root, "Overlay", "MaxMessages", 12),
            OverlayEnableAnimations = ReadBool(root, "Overlay", "EnableAnimations", true),
            OverlayEnableRoleColors = ReadBool(root, "Overlay", "EnableRoleColors", true),
            OverlayShowWaitingIndicator = ReadBool(root, "Overlay", "ShowWaitingIndicator", true),
            OverlayDockSide = OverlayPreferences.NormalizeDockSide(ReadString(root, "Overlay", "DockSide", OverlayPreferences.DockSideRight)),
            TranscriptionEnabled = ReadBool(root, "Transcription", "Enabled", false),
            TranscriptionEngine = TranscriptionOptions.NormalizeEngine(ReadString(root, "Transcription", "Engine", TranscriptionOptions.EngineWhisperLocal)),
            TranscriptionWhisperExecutablePath = ReadString(root, "Transcription", "WhisperExecutablePath", "tools/whisper/whisper-cli.exe"),
            TranscriptionWhisperModelPath = ReadString(root, "Transcription", "WhisperModelPath", "models/ggml-small.bin"),
            TranscriptionWhisperThreads = ReadInt(root, "Transcription", "WhisperThreads", 8),
            TranscriptionBaseUrl = ReadString(root, "Transcription", "BaseUrl", "https://api.openai.com/v1/"),
            TranscriptionEndpoint = ReadString(root, "Transcription", "Endpoint", "audio/transcriptions"),
            TranscriptionApiKey = ReadString(root, "Transcription", "ApiKey", string.Empty),
            TranscriptionModel = ReadString(root, "Transcription", "Model", "gpt-4o-mini-transcribe"),
            TranscriptionLanguage = ReadString(root, "Transcription", "Language", "es"),
            TranscriptionPrompt = ReadString(root, "Transcription", "Prompt", "Transcribe de forma clara y breve."),
            TranscriptionTimeoutSeconds = ReadInt(root, "Transcription", "TimeoutSeconds", 40),
            AudioSilenceToCloseMs = ReadInt(root, "Audio", "SilenceToCloseMs", 900),
            AudioMaxTurnSeconds = ReadInt(root, "Audio", "MaxTurnSeconds", 25),
            AudioSpeechDbThreshold = ReadDouble(root, "Audio", "SpeechDbThreshold", -42),
            AudioMinTurnDurationMs = ReadInt(root, "Audio", "MinTurnDurationMs", 600),
            AudioTargetSource = ReadString(root, "Audio", "TargetSource", "SystemLoopback"),
        };

        return snapshot;
    }

    public void Save(AppSettingsSnapshot snapshot)
    {
        var root = File.Exists(SettingsFilePath)
            ? JsonNode.Parse(File.ReadAllText(SettingsFilePath))?.AsObject() ?? new JsonObject()
            : new JsonObject();

        Write(root, "Appearance", "Theme", NormalizeTheme(snapshot.AppearanceTheme));

        Write(root, "Api", "BaseUrl", EnsureTrailingSlash(snapshot.ApiBaseUrl, "http://127.0.0.1:8010/"));
        Write(root, "Api", "TimeoutSeconds", Math.Max(5, snapshot.ApiTimeoutSeconds));
        Write(root, "Api", "RetryCount", Math.Max(0, snapshot.ApiRetryCount));
        Write(root, "Api", "InitialBackoffMs", Math.Max(100, snapshot.ApiInitialBackoffMs));
        Write(root, "Api", "EnableStreaming", snapshot.ApiEnableStreaming);
        Write(root, "Api", "StreamEndpointTemplate", snapshot.ApiStreamEndpointTemplate.Trim());
        Write(root, "Api", "AutoImportBundleOnEmptySessions", snapshot.ApiAutoImportBundleOnEmptySessions);
        Write(root, "Api", "SessionBundlePath", snapshot.ApiSessionBundlePath.Trim());
        Write(root, "Api", "SessionImportStrictCheck", snapshot.ApiSessionImportStrictCheck);
        Write(root, "Api", "BootstrapCaptureFile", snapshot.ApiBootstrapCaptureFile.Trim());

        Write(root, "Overlay", "Opacity", Math.Clamp(snapshot.OverlayOpacity, 0.55, 1.0));
        Write(root, "Overlay", "MessageFontSize", Math.Clamp(snapshot.OverlayMessageFontSize, 12, 30));
        Write(root, "Overlay", "MaxMessages", Math.Clamp(snapshot.OverlayMaxMessages, 4, 40));
        Write(root, "Overlay", "EnableAnimations", snapshot.OverlayEnableAnimations);
        Write(root, "Overlay", "EnableRoleColors", snapshot.OverlayEnableRoleColors);
        Write(root, "Overlay", "ShowWaitingIndicator", snapshot.OverlayShowWaitingIndicator);
        Write(root, "Overlay", "DockSide", OverlayPreferences.NormalizeDockSide(snapshot.OverlayDockSide));

        Write(root, "Transcription", "Enabled", snapshot.TranscriptionEnabled);
        Write(root, "Transcription", "Engine", TranscriptionOptions.NormalizeEngine(snapshot.TranscriptionEngine));
        Write(root, "Transcription", "WhisperExecutablePath", snapshot.TranscriptionWhisperExecutablePath.Trim());
        Write(root, "Transcription", "WhisperModelPath", snapshot.TranscriptionWhisperModelPath.Trim());
        Write(root, "Transcription", "WhisperThreads", Math.Clamp(snapshot.TranscriptionWhisperThreads, 1, 64));
        Write(root, "Transcription", "BaseUrl", EnsureTrailingSlash(snapshot.TranscriptionBaseUrl, "https://api.openai.com/v1/"));
        Write(root, "Transcription", "Endpoint", snapshot.TranscriptionEndpoint.Trim());
        Write(root, "Transcription", "ApiKey", snapshot.TranscriptionApiKey);
        Write(root, "Transcription", "Model", snapshot.TranscriptionModel.Trim());
        Write(root, "Transcription", "Language", snapshot.TranscriptionLanguage.Trim());
        Write(root, "Transcription", "Prompt", snapshot.TranscriptionPrompt);
        Write(root, "Transcription", "TimeoutSeconds", Math.Max(5, snapshot.TranscriptionTimeoutSeconds));

        Write(root, "Audio", "SilenceToCloseMs", Math.Max(250, snapshot.AudioSilenceToCloseMs));
        Write(root, "Audio", "MaxTurnSeconds", Math.Max(5, snapshot.AudioMaxTurnSeconds));
        Write(root, "Audio", "SpeechDbThreshold", snapshot.AudioSpeechDbThreshold);
        Write(root, "Audio", "MinTurnDurationMs", Math.Max(100, snapshot.AudioMinTurnDurationMs));
        Write(root, "Audio", "TargetSource", snapshot.AudioTargetSource.Trim());

        var json = root.ToJsonString(JsonOptions);
        File.WriteAllText(SettingsFilePath, json);
    }

    private static string NormalizeTheme(string? theme)
    {
        if (string.Equals(theme, "Dark", StringComparison.OrdinalIgnoreCase))
        {
            return "Dark";
        }

        if (string.Equals(theme, "Light", StringComparison.OrdinalIgnoreCase))
        {
            return "Light";
        }

        return "System";
    }

    private static string ReadString(JsonObject root, string section, string key, string fallback)
    {
        var value = root[section]?[key]?.GetValue<string>();
        return string.IsNullOrWhiteSpace(value) ? fallback : value;
    }

    private static int ReadInt(JsonObject root, string section, string key, int fallback)
    {
        var value = root[section]?[key]?.GetValue<int?>();
        return value ?? fallback;
    }

    private static double ReadDouble(JsonObject root, string section, string key, double fallback)
    {
        var value = root[section]?[key]?.GetValue<double?>();
        return value ?? fallback;
    }

    private static bool ReadBool(JsonObject root, string section, string key, bool fallback)
    {
        var value = root[section]?[key]?.GetValue<bool?>();
        return value ?? fallback;
    }

    private static void Write(JsonObject root, string section, string key, JsonNode? value)
    {
        if (root[section] is not JsonObject sectionNode)
        {
            sectionNode = new JsonObject();
            root[section] = sectionNode;
        }

        sectionNode[key] = value;
    }

    private static string EnsureTrailingSlash(string value, string fallback)
    {
        var clean = value.Trim();
        if (string.IsNullOrWhiteSpace(clean))
        {
            return fallback;
        }

        return clean.EndsWith("/", StringComparison.Ordinal) ? clean : clean + "/";
    }
}
