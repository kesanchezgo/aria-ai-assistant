namespace AIAssistant.Core.Transcription;

public sealed class TranscriptionOptions
{
    public const string SectionName = "Transcription";
    public const string EngineOpenAiCompatible = "OpenAiCompatible";
    public const string EngineWhisperLocal = "WhisperLocal";

    public bool Enabled { get; set; } = true;

    public string Engine { get; set; } = EngineWhisperLocal;

    public string WhisperExecutablePath { get; set; } = "tools/whisper/whisper-cli.exe";

    public string WhisperModelPath { get; set; } = "models/ggml-small.bin";

    public int WhisperThreads { get; set; } = Math.Max(4, Environment.ProcessorCount / 2);

    public string BaseUrl { get; set; } = "https://api.openai.com/v1/";

    public string Endpoint { get; set; } = "audio/transcriptions";

    public string ApiKey { get; set; } = string.Empty;

    public string Model { get; set; } = "gpt-4o-mini-transcribe";

    public string Language { get; set; } = "es";

    public string Prompt { get; set; } = "";

    public int TimeoutSeconds { get; set; } = 40;

    public static string NormalizeEngine(string? value)
    {
        return string.Equals(value, EngineOpenAiCompatible, StringComparison.OrdinalIgnoreCase)
            ? EngineOpenAiCompatible
            : EngineWhisperLocal;
    }
}