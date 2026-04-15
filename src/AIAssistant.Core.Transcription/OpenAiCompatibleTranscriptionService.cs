using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging;

namespace AIAssistant.Core.Transcription;

public sealed class OpenAiCompatibleTranscriptionService : IAudioTranscriptionService
{
    private readonly HttpClient _httpClient;
    private readonly TranscriptionOptions _options;
    private readonly ILogger<OpenAiCompatibleTranscriptionService> _logger;

    public OpenAiCompatibleTranscriptionService(
        HttpClient httpClient,
        TranscriptionOptions options,
        ILogger<OpenAiCompatibleTranscriptionService> logger)
    {
        _httpClient = httpClient;
        _options = options;
        _logger = logger;

        if (!string.IsNullOrWhiteSpace(_options.ApiKey))
        {
            _httpClient.DefaultRequestHeaders.Authorization =
                new AuthenticationHeaderValue("Bearer", _options.ApiKey);
        }
    }

    public bool IsEnabled => _options.Enabled;

    public async Task<string> TranscribeAsync(byte[] waveBytes, CancellationToken cancellationToken = default)
    {
        if (!_options.Enabled)
        {
            return string.Empty;
        }

        if (waveBytes.Length == 0)
        {
            return string.Empty;
        }

        using var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(waveBytes);
        file.Headers.ContentType = new MediaTypeHeaderValue("audio/wav");

        form.Add(file, "file", "turn.wav");
        form.Add(new StringContent(_options.Model, Encoding.UTF8), "model");

        if (!string.IsNullOrWhiteSpace(_options.Language))
        {
            form.Add(new StringContent(_options.Language, Encoding.UTF8), "language");
        }

        if (!string.IsNullOrWhiteSpace(_options.Prompt))
        {
            form.Add(new StringContent(_options.Prompt, Encoding.UTF8), "prompt");
        }

        using var response = await _httpClient.PostAsync(_options.Endpoint, form, cancellationToken);

        if (!response.IsSuccessStatusCode)
        {
            var body = await response.Content.ReadAsStringAsync(cancellationToken);
            _logger.LogWarning(
                "STT respondio con error HTTP {StatusCode}: {Body}",
                (int)response.StatusCode,
                body);
            return string.Empty;
        }

        var json = await response.Content.ReadAsStringAsync(cancellationToken);
        return ExtractText(json);
    }

    private static string ExtractText(string json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return string.Empty;
        }

        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;

        if (TryRead(root, out var direct))
        {
            return direct;
        }

        if (root.ValueKind == JsonValueKind.Object
            && root.TryGetProperty("choices", out var choices)
            && choices.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in choices.EnumerateArray())
            {
                if (TryRead(item, out var choiceText))
                {
                    return choiceText;
                }

                if (item.ValueKind == JsonValueKind.Object
                    && item.TryGetProperty("message", out var message)
                    && TryRead(message, out var nestedContent))
                {
                    return nestedContent;
                }
            }
        }

        return string.Empty;
    }

    private static bool TryRead(JsonElement element, out string value)
    {
        foreach (var key in new[] { "text", "transcript", "content", "message", "response" })
        {
            if (element.ValueKind == JsonValueKind.Object
                && element.TryGetProperty(key, out var prop)
                && prop.ValueKind == JsonValueKind.String)
            {
                value = prop.GetString() ?? string.Empty;
                return !string.IsNullOrWhiteSpace(value);
            }
        }

        value = string.Empty;
        return false;
    }
}