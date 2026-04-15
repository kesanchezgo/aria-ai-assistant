using System.Globalization;
using AIAssistant.Core.Transcription;
using AIAssistant.UI.Overlay;

namespace AIAssistant.ClientApp.Configuration;

public sealed class AppSettingsDialogModel
{
    public string AppearanceTheme { get; set; } = "System";

    public string ApiBaseUrl { get; set; } = string.Empty;

    public string ApiTimeoutSeconds { get; set; } = string.Empty;

    public string ApiRetryCount { get; set; } = string.Empty;

    public string ApiInitialBackoffMs { get; set; } = string.Empty;

    public bool ApiEnableStreaming { get; set; } = true;

    public string ApiStreamEndpointTemplate { get; set; } = string.Empty;

    public bool ApiAutoImportBundleOnEmptySessions { get; set; } = true;

    public string ApiSessionBundlePath { get; set; } = string.Empty;

    public bool ApiSessionImportStrictCheck { get; set; } = true;

    public string ApiBootstrapCaptureFile { get; set; } = string.Empty;

    public string OverlayOpacityPercent { get; set; } = string.Empty;

    public string OverlayMessageFontSize { get; set; } = string.Empty;

    public string OverlayMaxMessages { get; set; } = string.Empty;

    public bool OverlayEnableAnimations { get; set; } = true;

    public bool OverlayEnableRoleColors { get; set; } = true;

    public bool OverlayShowWaitingIndicator { get; set; } = true;

    public string OverlayDockSide { get; set; } = OverlayPreferences.DockSideRight;

    public bool TranscriptionEnabled { get; set; }

    public string TranscriptionEngine { get; set; } = TranscriptionOptions.EngineWhisperLocal;

    public string TranscriptionWhisperExecutablePath { get; set; } = string.Empty;

    public string TranscriptionWhisperModelPath { get; set; } = string.Empty;

    public string TranscriptionWhisperThreads { get; set; } = string.Empty;

    public string TranscriptionBaseUrl { get; set; } = string.Empty;

    public string TranscriptionEndpoint { get; set; } = string.Empty;

    public string TranscriptionApiKey { get; set; } = string.Empty;

    public string TranscriptionModel { get; set; } = string.Empty;

    public string TranscriptionLanguage { get; set; } = string.Empty;

    public string TranscriptionPrompt { get; set; } = string.Empty;

    public string TranscriptionTimeoutSeconds { get; set; } = string.Empty;

    public string AudioSilenceToCloseMs { get; set; } = string.Empty;

    public string AudioMaxTurnSeconds { get; set; } = string.Empty;

    public string AudioSpeechDbThreshold { get; set; } = string.Empty;

    public string AudioMinTurnDurationMs { get; set; } = string.Empty;

    public string AudioTargetSource { get; set; } = string.Empty;

    public static AppSettingsDialogModel FromSnapshot(AppSettingsSnapshot snapshot)
    {
        return new AppSettingsDialogModel
        {
            AppearanceTheme = NormalizeTheme(snapshot.AppearanceTheme),
            ApiBaseUrl = snapshot.ApiBaseUrl,
            ApiTimeoutSeconds = snapshot.ApiTimeoutSeconds.ToString(CultureInfo.InvariantCulture),
            ApiRetryCount = snapshot.ApiRetryCount.ToString(CultureInfo.InvariantCulture),
            ApiInitialBackoffMs = snapshot.ApiInitialBackoffMs.ToString(CultureInfo.InvariantCulture),
            ApiEnableStreaming = snapshot.ApiEnableStreaming,
            ApiStreamEndpointTemplate = snapshot.ApiStreamEndpointTemplate,
            ApiAutoImportBundleOnEmptySessions = snapshot.ApiAutoImportBundleOnEmptySessions,
            ApiSessionBundlePath = snapshot.ApiSessionBundlePath,
            ApiSessionImportStrictCheck = snapshot.ApiSessionImportStrictCheck,
            ApiBootstrapCaptureFile = snapshot.ApiBootstrapCaptureFile,
            OverlayOpacityPercent = Math.Round(snapshot.OverlayOpacity * 100).ToString(CultureInfo.InvariantCulture),
            OverlayMessageFontSize = snapshot.OverlayMessageFontSize.ToString(CultureInfo.InvariantCulture),
            OverlayMaxMessages = snapshot.OverlayMaxMessages.ToString(CultureInfo.InvariantCulture),
            OverlayEnableAnimations = snapshot.OverlayEnableAnimations,
            OverlayEnableRoleColors = snapshot.OverlayEnableRoleColors,
            OverlayShowWaitingIndicator = snapshot.OverlayShowWaitingIndicator,
            OverlayDockSide = OverlayPreferences.NormalizeDockSide(snapshot.OverlayDockSide),
            TranscriptionEnabled = snapshot.TranscriptionEnabled,
            TranscriptionEngine = TranscriptionOptions.NormalizeEngine(snapshot.TranscriptionEngine),
            TranscriptionWhisperExecutablePath = snapshot.TranscriptionWhisperExecutablePath,
            TranscriptionWhisperModelPath = snapshot.TranscriptionWhisperModelPath,
            TranscriptionWhisperThreads = snapshot.TranscriptionWhisperThreads.ToString(CultureInfo.InvariantCulture),
            TranscriptionBaseUrl = snapshot.TranscriptionBaseUrl,
            TranscriptionEndpoint = snapshot.TranscriptionEndpoint,
            TranscriptionApiKey = snapshot.TranscriptionApiKey,
            TranscriptionModel = snapshot.TranscriptionModel,
            TranscriptionLanguage = snapshot.TranscriptionLanguage,
            TranscriptionPrompt = snapshot.TranscriptionPrompt,
            TranscriptionTimeoutSeconds = snapshot.TranscriptionTimeoutSeconds.ToString(CultureInfo.InvariantCulture),
            AudioSilenceToCloseMs = snapshot.AudioSilenceToCloseMs.ToString(CultureInfo.InvariantCulture),
            AudioMaxTurnSeconds = snapshot.AudioMaxTurnSeconds.ToString(CultureInfo.InvariantCulture),
            AudioSpeechDbThreshold = snapshot.AudioSpeechDbThreshold.ToString(CultureInfo.InvariantCulture),
            AudioMinTurnDurationMs = snapshot.AudioMinTurnDurationMs.ToString(CultureInfo.InvariantCulture),
            AudioTargetSource = snapshot.AudioTargetSource,
        };
    }

    public bool TryBuildSnapshot(out AppSettingsSnapshot snapshot, out string validationError)
    {
        snapshot = new AppSettingsSnapshot();
        validationError = string.Empty;

        if (!TryParseUri(ApiBaseUrl, out var apiBaseUrl))
        {
            validationError = "Api.BaseUrl no es una URL valida.";
            return false;
        }

        var normalizedTheme = NormalizeTheme(AppearanceTheme);

        if (!TryParsePositiveInt(ApiTimeoutSeconds, 5, out var apiTimeoutSeconds))
        {
            validationError = "Api.TimeoutSeconds debe ser un entero >= 5.";
            return false;
        }

        if (!TryParsePositiveInt(ApiRetryCount, 0, out var apiRetryCount))
        {
            validationError = "Api.RetryCount debe ser un entero >= 0.";
            return false;
        }

        if (!TryParsePositiveInt(ApiInitialBackoffMs, 100, out var apiInitialBackoffMs))
        {
            validationError = "Api.InitialBackoffMs debe ser un entero >= 100.";
            return false;
        }

        var normalizedTranscriptionEngine = TranscriptionOptions.NormalizeEngine(TranscriptionEngine);
        var requiresRemoteStt = string.Equals(
            normalizedTranscriptionEngine,
            TranscriptionOptions.EngineOpenAiCompatible,
            StringComparison.Ordinal);

        var transcriptionBaseUrl = "https://api.openai.com/v1/";
        var transcriptionWhisperExecutablePath = TranscriptionWhisperExecutablePath.Trim();
        var transcriptionWhisperModelPath = TranscriptionWhisperModelPath.Trim();
        var transcriptionWhisperThreads = 8;

        if (requiresRemoteStt && !TryParseUri(TranscriptionBaseUrl, out transcriptionBaseUrl))
        {
            validationError = "Transcription.BaseUrl no es una URL valida.";
            return false;
        }

        if (!requiresRemoteStt)
        {
            if (string.IsNullOrWhiteSpace(transcriptionWhisperExecutablePath))
            {
                validationError = "Transcription.WhisperExecutablePath no puede estar vacio en modo WhisperLocal.";
                return false;
            }

            if (string.IsNullOrWhiteSpace(transcriptionWhisperModelPath))
            {
                validationError = "Transcription.WhisperModelPath no puede estar vacio en modo WhisperLocal.";
                return false;
            }

            if (!TryParsePositiveInt(TranscriptionWhisperThreads, 1, out transcriptionWhisperThreads)
                || transcriptionWhisperThreads > 64)
            {
                validationError = "Transcription.WhisperThreads debe estar entre 1 y 64.";
                return false;
            }
        }

        if (!TryParsePositiveInt(TranscriptionTimeoutSeconds, 5, out var transcriptionTimeoutSeconds))
        {
            validationError = "Transcription.TimeoutSeconds debe ser un entero >= 5.";
            return false;
        }

        if (!TryParsePositiveInt(AudioSilenceToCloseMs, 250, out var audioSilenceToCloseMs))
        {
            validationError = "Audio.SilenceToCloseMs debe ser un entero >= 250.";
            return false;
        }

        if (!TryParsePositiveInt(AudioMaxTurnSeconds, 5, out var audioMaxTurnSeconds))
        {
            validationError = "Audio.MaxTurnSeconds debe ser un entero >= 5.";
            return false;
        }

        if (!TryParseDouble(AudioSpeechDbThreshold, out var audioSpeechDbThreshold))
        {
            validationError = "Audio.SpeechDbThreshold debe ser numerico (ejemplo: -42).";
            return false;
        }

        if (!TryParsePositiveInt(AudioMinTurnDurationMs, 100, out var audioMinTurnDurationMs))
        {
            validationError = "Audio.MinTurnDurationMs debe ser un entero >= 100.";
            return false;
        }

        if (string.IsNullOrWhiteSpace(ApiStreamEndpointTemplate))
        {
            validationError = "Api.StreamEndpointTemplate no puede estar vacio.";
            return false;
        }

        if (string.IsNullOrWhiteSpace(ApiBootstrapCaptureFile))
        {
            validationError = "Api.BootstrapCaptureFile no puede estar vacio.";
            return false;
        }

        if (!TryParsePositiveInt(OverlayOpacityPercent, 55, out var overlayOpacityPercent)
            || overlayOpacityPercent > 100)
        {
            validationError = "Overlay.Opacity debe estar entre 55 y 100 (%).";
            return false;
        }

        if (!TryParseDouble(OverlayMessageFontSize, out var overlayMessageFontSize)
            || overlayMessageFontSize < 12
            || overlayMessageFontSize > 30)
        {
            validationError = "Overlay.MessageFontSize debe estar entre 12 y 30.";
            return false;
        }

        if (!TryParsePositiveInt(OverlayMaxMessages, 4, out var overlayMaxMessages)
            || overlayMaxMessages > 40)
        {
            validationError = "Overlay.MaxMessages debe estar entre 4 y 40.";
            return false;
        }

        if (requiresRemoteStt && string.IsNullOrWhiteSpace(TranscriptionEndpoint))
        {
            validationError = "Transcription.Endpoint no puede estar vacio.";
            return false;
        }

        if (requiresRemoteStt && string.IsNullOrWhiteSpace(TranscriptionModel))
        {
            validationError = "Transcription.Model no puede estar vacio.";
            return false;
        }

        if (string.IsNullOrWhiteSpace(AudioTargetSource))
        {
            validationError = "Audio.TargetSource no puede estar vacio.";
            return false;
        }

        snapshot = new AppSettingsSnapshot
        {
            AppearanceTheme = normalizedTheme,
            ApiBaseUrl = apiBaseUrl,
            ApiTimeoutSeconds = apiTimeoutSeconds,
            ApiRetryCount = apiRetryCount,
            ApiInitialBackoffMs = apiInitialBackoffMs,
            ApiEnableStreaming = ApiEnableStreaming,
            ApiStreamEndpointTemplate = ApiStreamEndpointTemplate.Trim(),
            ApiAutoImportBundleOnEmptySessions = ApiAutoImportBundleOnEmptySessions,
            ApiSessionBundlePath = ApiSessionBundlePath.Trim(),
            ApiSessionImportStrictCheck = ApiSessionImportStrictCheck,
            ApiBootstrapCaptureFile = ApiBootstrapCaptureFile.Trim(),
            OverlayOpacity = overlayOpacityPercent / 100d,
            OverlayMessageFontSize = overlayMessageFontSize,
            OverlayMaxMessages = overlayMaxMessages,
            OverlayEnableAnimations = OverlayEnableAnimations,
            OverlayEnableRoleColors = OverlayEnableRoleColors,
            OverlayShowWaitingIndicator = OverlayShowWaitingIndicator,
            OverlayDockSide = OverlayPreferences.NormalizeDockSide(OverlayDockSide),
            TranscriptionEnabled = TranscriptionEnabled,
            TranscriptionEngine = normalizedTranscriptionEngine,
            TranscriptionWhisperExecutablePath = string.IsNullOrWhiteSpace(transcriptionWhisperExecutablePath)
                ? "tools/whisper/whisper-cli.exe"
                : transcriptionWhisperExecutablePath,
            TranscriptionWhisperModelPath = string.IsNullOrWhiteSpace(transcriptionWhisperModelPath)
                ? "models/ggml-small.bin"
                : transcriptionWhisperModelPath,
            TranscriptionWhisperThreads = Math.Clamp(transcriptionWhisperThreads, 1, 64),
            TranscriptionBaseUrl = transcriptionBaseUrl,
            TranscriptionEndpoint = string.IsNullOrWhiteSpace(TranscriptionEndpoint)
                ? "audio/transcriptions"
                : TranscriptionEndpoint.Trim(),
            TranscriptionApiKey = TranscriptionApiKey,
            TranscriptionModel = string.IsNullOrWhiteSpace(TranscriptionModel)
                ? "gpt-4o-mini-transcribe"
                : TranscriptionModel.Trim(),
            TranscriptionLanguage = string.IsNullOrWhiteSpace(TranscriptionLanguage) ? "es" : TranscriptionLanguage.Trim(),
            TranscriptionPrompt = TranscriptionPrompt,
            TranscriptionTimeoutSeconds = transcriptionTimeoutSeconds,
            AudioSilenceToCloseMs = audioSilenceToCloseMs,
            AudioMaxTurnSeconds = audioMaxTurnSeconds,
            AudioSpeechDbThreshold = audioSpeechDbThreshold,
            AudioMinTurnDurationMs = audioMinTurnDurationMs,
            AudioTargetSource = AudioTargetSource.Trim(),
        };

        return true;
    }

    private static bool TryParsePositiveInt(string text, int minValue, out int value)
    {
        var ok = int.TryParse(text, NumberStyles.Integer, CultureInfo.InvariantCulture, out value)
            || int.TryParse(text, NumberStyles.Integer, CultureInfo.CurrentCulture, out value);

        return ok && value >= minValue;
    }

    private static bool TryParseDouble(string text, out double value)
    {
        var ok = double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out value)
            || double.TryParse(text, NumberStyles.Float, CultureInfo.CurrentCulture, out value);

        return ok;
    }

    private static bool TryParseUri(string text, out string normalized)
    {
        normalized = string.Empty;
        if (string.IsNullOrWhiteSpace(text))
        {
            return false;
        }

        var value = text.Trim();
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri))
        {
            return false;
        }

        normalized = uri.ToString();
        return true;
    }

    private static string NormalizeTheme(string? value)
    {
        if (string.Equals(value, "Dark", StringComparison.OrdinalIgnoreCase))
        {
            return "Dark";
        }

        if (string.Equals(value, "Light", StringComparison.OrdinalIgnoreCase))
        {
            return "Light";
        }

        return "System";
    }
}
