using AIAssistant.Core.Prompting;
using AIAssistant.Core.Audio;
using AIAssistant.Shared.Contracts.Api;
using AIAssistant.Shared.Contracts.Diagnostics;
using AIAssistant.Shared.Contracts.Profiles;
using AIAssistant.UI.Overlay;
using System.Text.Json;

namespace AIAssistant.Tests;

public class PromptPolicyServiceTests
{
    [Fact]
    public void BuildPrompt_InterviewMode_ContainsShortResponseGuardrail()
    {
        var service = new PromptPolicyService();

        var prompt = service.BuildPrompt(ProfileMode.InterviewAssistedEs, "Cuentame sobre ti");

        Assert.Contains("1 a 3 frases", prompt, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("sin tono de libro", prompt, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void BuildPrompt_EnglishPractice_AddsFixInstruction()
    {
        var service = new PromptPolicyService();

        var prompt = service.BuildPrompt(ProfileMode.EnglishPractice, "I want improve my speaking");

        Assert.Contains("Fix:", prompt, StringComparison.Ordinal);
    }

    [Fact]
    public void ProfileCatalog_InterviewMode_HasExpectedTone()
    {
        var tone = ProfileCatalog.GetTone(ProfileMode.InterviewAssistedEs);

        Assert.Equal("Efficient", tone.Preset);
        Assert.Equal("Less", tone.Warm);
        Assert.Equal("Less", tone.Enthusiastic);
        Assert.Equal("Less", tone.HeadersAndLists);
        Assert.Equal("Less", tone.Emoji);
    }

    [Fact]
    public void AudioTurnDetector_ClosesTurn_AfterConfiguredSilence()
    {
        var options = new TurnDetectionOptions
        {
            SilenceToCloseMs = 300,
            MaxTurnSeconds = 15,
            SpeechDbThreshold = -40,
            MinTurnDurationMs = 200,
            TargetSource = AudioInputSource.SystemLoopback,
        };

        var detector = new AudioTurnDetector(options);

        var speech = CreateChunk(AudioInputSource.SystemLoopback, amplitude: 12000, durationMs: 200);
        var silenceA = CreateChunk(AudioInputSource.SystemLoopback, amplitude: 0, durationMs: 160);
        var silenceB = CreateChunk(AudioInputSource.SystemLoopback, amplitude: 0, durationMs: 180);

        Assert.Null(detector.Process(speech));
        Assert.Null(detector.Process(silenceA));

        var closed = detector.Process(silenceB);
        Assert.NotNull(closed);
        Assert.True(closed!.DurationMs >= 200);
        Assert.NotEmpty(closed.WaveBytes);
    }

    [Fact]
    public void AudioTurnDetector_IgnoresNonTargetSource()
    {
        var options = new TurnDetectionOptions
        {
            SilenceToCloseMs = 300,
            TargetSource = AudioInputSource.SystemLoopback,
        };

        var detector = new AudioTurnDetector(options);
        var micSpeech = CreateChunk(AudioInputSource.Microphone, amplitude: 12000, durationMs: 300);

        var result = detector.Process(micSpeech);
        Assert.Null(result);
    }

    [Fact]
    public void OverlayStateStore_HighlightsOnlyLatestMessage()
    {
        var store = new OverlayStateStore();

        store.AddMessage("Sistema", "Inicializado", highlight: true);
        store.AddMessage("IA", "Respuesta reciente", highlight: true);

        var items = store.Messages;
        Assert.Equal(2, items.Count);
        Assert.False(items[0].Highlight);
        Assert.True(items[1].Highlight);
    }

    [Fact]
    public void OverlayStateStore_Clear_RemovesAllMessages()
    {
        var store = new OverlayStateStore();
        store.AddMessage("Tu", "Hola", highlight: false);

        store.Clear();

        Assert.Empty(store.Messages);
    }

    [Fact]
    public void LatencyTracker_BuildSummary_ReturnsP95AndAverage()
    {
        var tracker = new LatencyTracker();

        tracker.Add(new LatencySample("audio", 180, 520, 30, 770, 1500, DateTimeOffset.Now));
        tracker.Add(new LatencySample("audio", 120, 430, 22, 610, 1200, DateTimeOffset.Now));
        tracker.Add(new LatencySample("manual", 0, 310, 14, 340, 0, DateTimeOffset.Now));

        var summary = tracker.BuildSummary();

        Assert.Contains("p95", summary, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Prom", summary, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("API", summary, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void SendMessageResponse_ResolveAssistantText_IgnoresBooleanScalars()
    {
        using var document = JsonDocument.Parse("{\"ok\":true,\"done\":false}");
        var extra = document.RootElement
            .EnumerateObject()
            .ToDictionary(p => p.Name, p => p.Value.Clone());

        var response = new SendMessageResponse
        {
            Extra = extra,
        };

        Assert.True(string.IsNullOrWhiteSpace(response.ResolveAssistantText()));
    }

    [Fact]
    public void SendMessageResponse_ResolveAssistantText_UsesAssistantTextFromNestedPayload()
    {
        using var document = JsonDocument.Parse("{\"ok\":true,\"payload\":{\"assistant_text\":\"Respuesta correcta\"}}");
        var extra = document.RootElement
            .EnumerateObject()
            .ToDictionary(p => p.Name, p => p.Value.Clone());

        var response = new SendMessageResponse
        {
            Extra = extra,
        };

        Assert.Equal("Respuesta correcta", response.ResolveAssistantText());
    }

    [Fact]
    public void SendMessageResponse_ResolveAssistantText_PrioritizesReplyOverSessionId()
    {
        using var document = JsonDocument.Parse("{\"ok\":true,\"session_id\":\"d6778fc2-295f-41f0-948a-a10d45352240\",\"reply\":\"Claro. Que necesitas?\"}");
        var extra = document.RootElement
            .EnumerateObject()
            .ToDictionary(p => p.Name, p => p.Value.Clone());

        var response = new SendMessageResponse
        {
            Extra = extra,
        };

        Assert.Equal("Claro. Que necesitas?", response.ResolveAssistantText());
    }

    [Fact]
    public void SendMessageResponse_ResolveAssistantText_DoesNotReturnSessionIdWhenOnlyGuidExists()
    {
        using var document = JsonDocument.Parse("{\"ok\":true,\"session_id\":\"d6778fc2-295f-41f0-948a-a10d45352240\"}");
        var extra = document.RootElement
            .EnumerateObject()
            .ToDictionary(p => p.Name, p => p.Value.Clone());

        var response = new SendMessageResponse
        {
            Extra = extra,
        };

        Assert.True(string.IsNullOrWhiteSpace(response.ResolveAssistantText()));
    }

    private static AudioChunk CreateChunk(AudioInputSource source, short amplitude, int durationMs)
    {
        const int sampleRate = 16000;
        const int channels = 1;
        const int bitsPerSample = 16;

        var sampleCount = sampleRate * durationMs / 1000;
        var buffer = new byte[sampleCount * 2];

        for (var i = 0; i < sampleCount; i++)
        {
            var bytes = BitConverter.GetBytes(amplitude);
            buffer[i * 2] = bytes[0];
            buffer[(i * 2) + 1] = bytes[1];
        }

        return new AudioChunk(
            Source: source,
            Buffer: buffer,
            BytesRecorded: buffer.Length,
            SampleRate: sampleRate,
            Channels: channels,
            BitsPerSample: bitsPerSample,
            IsFloat: false,
            DurationMs: durationMs,
            Timestamp: DateTimeOffset.Now);
    }
}