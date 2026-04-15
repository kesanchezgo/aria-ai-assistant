namespace AIAssistant.ClientApp.Configuration;

public sealed class AppSettingsSnapshot
{
    public string AppearanceTheme { get; set; } = "System";

    public string ApiBaseUrl { get; set; } = "http://127.0.0.1:8010/";

    public int ApiTimeoutSeconds { get; set; } = 20;

    public int ApiRetryCount { get; set; } = 2;

    public int ApiInitialBackoffMs { get; set; } = 250;

    public bool ApiEnableStreaming { get; set; } = true;

    public string ApiStreamEndpointTemplate { get; set; } = "sessions/{sessionId}/message/stream";

    public bool ApiAutoImportBundleOnEmptySessions { get; set; } = true;

    public string ApiSessionBundlePath { get; set; } = string.Empty;

    public bool ApiSessionImportStrictCheck { get; set; } = true;

    public string ApiBootstrapCaptureFile { get; set; } = "capture.ndjson";

    public double OverlayOpacity { get; set; } = 0.9;

    public double OverlayMessageFontSize { get; set; } = 17;

    public int OverlayMaxMessages { get; set; } = 12;

    public bool OverlayEnableAnimations { get; set; } = true;

    public bool OverlayEnableRoleColors { get; set; } = true;

    public bool OverlayShowWaitingIndicator { get; set; } = true;

    public string OverlayDockSide { get; set; } = "Right";

    public bool TranscriptionEnabled { get; set; } = true;

    public string TranscriptionEngine { get; set; } = "WhisperLocal";

    public string TranscriptionWhisperExecutablePath { get; set; } = "tools/whisper/whisper-cli.exe";

    public string TranscriptionWhisperModelPath { get; set; } = "models/ggml-small.bin";

    public int TranscriptionWhisperThreads { get; set; } = 8;

    public string TranscriptionBaseUrl { get; set; } = "https://api.openai.com/v1/";

    public string TranscriptionEndpoint { get; set; } = "audio/transcriptions";

    public string TranscriptionApiKey { get; set; } = string.Empty;

    public string TranscriptionModel { get; set; } = "gpt-4o-mini-transcribe";

    public string TranscriptionLanguage { get; set; } = "es";

    public string TranscriptionPrompt { get; set; } = "Transcribe de forma clara y breve.";

    public int TranscriptionTimeoutSeconds { get; set; } = 40;

    public int AudioSilenceToCloseMs { get; set; } = 900;

    public int AudioMaxTurnSeconds { get; set; } = 25;

    public double AudioSpeechDbThreshold { get; set; } = -38;

    public int AudioMinTurnDurationMs { get; set; } = 600;

    public string AudioTargetSource { get; set; } = "SystemLoopback";
}
