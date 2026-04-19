using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace AIAssistant.Shared.Contracts.Api;

public sealed record HealthResponse
{
    [JsonPropertyName("ok")]
    public bool Ok { get; init; }

    [JsonPropertyName("active_sessions")]
    public int ActiveSessions { get; init; }
}

public sealed record SessionsResponse
{
    [JsonPropertyName("sessions")]
    public IReadOnlyList<string> Sessions { get; init; } = Array.Empty<string>();

    [JsonPropertyName("count")]
    public int Count { get; init; }
}

public sealed record DynamicApiResponse
{
    [JsonExtensionData]
    public Dictionary<string, JsonElement> Data { get; init; } = new();

    public string? ResolveSessionId()
    {
        return JsonSearch.FindFirstString(Data, "session_id", "sessionId", "id");
    }

    public string? ResolveConversationId()
    {
        return JsonSearch.FindFirstString(Data, "conversation_id", "conversationId", "id");
    }

    public string? FindFirstString(params string[] keys)
    {
        return JsonSearch.FindFirstString(Data, keys);
    }
}

public sealed record SessionStatusResponse
{
    [JsonPropertyName("source_note")]
    public string? SourceNote { get; init; }

    [JsonPropertyName("mode")]
    public string? Mode { get; init; }

    [JsonPropertyName("api_prefix")]
    public string? ApiPrefix { get; init; }

    [JsonPropertyName("conversation_id")]
    public string? ConversationId { get; init; }

    [JsonPropertyName("parent_message_id")]
    public string? ParentMessageId { get; init; }

    [JsonPropertyName("status_lines")]
    public IReadOnlyList<string> StatusLines { get; init; } = Array.Empty<string>();

    [JsonPropertyName("session_id")]
    public string? SessionId { get; init; }
}

public sealed record SessionWatchdogResponse
{
    [JsonPropertyName("session_id")]
    public string SessionId { get; init; } = string.Empty;

    [JsonPropertyName("watchdog")]
    public WatchdogPayload Watchdog { get; init; } = new();
}

public sealed record WatchdogPayload
{
    [JsonPropertyName("mode")]
    public string? Mode { get; init; }

    [JsonPropertyName("api_prefix")]
    public string? ApiPrefix { get; init; }

    [JsonPropertyName("warn_before_seconds")]
    public int WarnBeforeSeconds { get; init; }

    [JsonPropertyName("bearer_seconds_left")]
    public long BearerSecondsLeft { get; init; }

    [JsonPropertyName("bearer_expired")]
    public bool BearerExpired { get; init; }

    [JsonPropertyName("bearer_expiring_soon")]
    public bool BearerExpiringSoon { get; init; }

    [JsonPropertyName("missing_headers")]
    public IReadOnlyList<string> MissingHeaders { get; init; } = Array.Empty<string>();

    [JsonPropertyName("warnings")]
    public IReadOnlyList<string> Warnings { get; init; } = Array.Empty<string>();

    [JsonPropertyName("recommend_recapture")]
    public bool RecommendRecapture { get; init; }

    [JsonPropertyName("refresh_flags")]
    public RefreshFlags RefreshFlags { get; init; } = new();

    [JsonPropertyName("refresh_token_present")]
    public bool RefreshTokenPresent { get; init; }
}

public sealed record RefreshFlags
{
    [JsonPropertyName("auth_enabled")]
    public bool AuthEnabled { get; init; }

    [JsonPropertyName("sentinel_enabled")]
    public bool SentinelEnabled { get; init; }

    [JsonPropertyName("conduit_enabled")]
    public bool ConduitEnabled { get; init; }
}

public sealed record ConversationsResponse
{
    [JsonPropertyName("session_id")]
    public string? SessionId { get; init; }

    [JsonPropertyName("items")]
    public IReadOnlyList<ConversationItem> Items { get; init; } = Array.Empty<ConversationItem>();

    [JsonPropertyName("count")]
    public int Count { get; init; }

    [JsonPropertyName("recovered")]
    public bool Recovered { get; init; }

    [JsonPropertyName("recovery_note")]
    public string? RecoveryNote { get; init; }
}

public sealed record ConversationItem
{
    [JsonPropertyName("id")]
    public string Id { get; init; } = string.Empty;

    [JsonPropertyName("title")]
    public string Title { get; init; } = string.Empty;

    [JsonPropertyName("update_time")]
    public DateTimeOffset? UpdateTime { get; init; }

    [JsonPropertyName("is_archived")]
    public bool IsArchived { get; init; }
}

public sealed record SendMessageResponse
{
    private static readonly Regex LeadingOutputLabelRegex = new(
        @"^\s*output\s*:\s*",
        RegexOptions.Compiled | RegexOptions.CultureInvariant | RegexOptions.IgnoreCase);

    private static readonly string[] AssistantTextKeys =
    {
        "reply",
        "assistant_text",
        "answer",
        "output_text",
        "response",
        "text",
        "message",
        "content",
        "delta",
    };

    [JsonPropertyName("text")]
    public string? Text { get; init; }

    [JsonPropertyName("message")]
    public string? Message { get; init; }

    [JsonPropertyName("response")]
    public string? Response { get; init; }

    [JsonExtensionData]
    public Dictionary<string, JsonElement> Extra { get; init; } = new();

    public string? ResolveAssistantText()
    {
        foreach (var direct in new[] { Text, Message, Response })
        {
            if (TryNormalizeAssistantText(direct, out var normalized))
            {
                return normalized;
            }
        }

        var fromExtra = FindAssistantTextInPayload(Extra);
        return fromExtra;
    }

    private static string? FindAssistantTextInPayload(IReadOnlyDictionary<string, JsonElement> payload)
    {
        foreach (var key in AssistantTextKeys)
        {
            foreach (var item in payload)
            {
                if (!string.Equals(item.Key, key, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                var direct = ExtractAssistantText(item.Value, allowScalarString: true, depth: 0);
                if (!string.IsNullOrWhiteSpace(direct))
                {
                    return direct;
                }
            }
        }

        foreach (var item in payload)
        {
            var nested = ExtractAssistantText(item.Value, allowScalarString: false, depth: 0);
            if (!string.IsNullOrWhiteSpace(nested))
            {
                return nested;
            }
        }

        return null;
    }

    private static string? ExtractAssistantText(JsonElement element, bool allowScalarString, int depth)
    {
        if (depth > 10)
        {
            return null;
        }

        switch (element.ValueKind)
        {
            case JsonValueKind.String:
                if (!allowScalarString)
                {
                    return null;
                }

                return TryNormalizeAssistantText(element.GetString(), out var normalized)
                    ? normalized
                    : null;

            case JsonValueKind.Object:
                foreach (var key in AssistantTextKeys)
                {
                    if (!TryGetPropertyIgnoreCase(element, key, out var prop))
                    {
                        continue;
                    }

                    var direct = ExtractAssistantText(prop, allowScalarString: true, depth + 1);
                    if (!string.IsNullOrWhiteSpace(direct))
                    {
                        return direct;
                    }
                }

                foreach (var prop in element.EnumerateObject())
                {
                    var nested = ExtractAssistantText(prop.Value, allowScalarString: false, depth + 1);
                    if (!string.IsNullOrWhiteSpace(nested))
                    {
                        return nested;
                    }
                }

                return null;

            case JsonValueKind.Array:
                foreach (var item in element.EnumerateArray())
                {
                    var nested = ExtractAssistantText(item, allowScalarString, depth + 1);
                    if (!string.IsNullOrWhiteSpace(nested))
                    {
                        return nested;
                    }
                }

                return null;

            default:
                return null;
        }
    }

    private static bool TryGetPropertyIgnoreCase(JsonElement element, string propertyName, out JsonElement value)
    {
        foreach (var prop in element.EnumerateObject())
        {
            if (!string.Equals(prop.Name, propertyName, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            value = prop.Value;
            return true;
        }

        value = default;
        return false;
    }

    private static bool TryNormalizeAssistantText(string? value, out string normalized)
    {
        normalized = string.Empty;
        if (string.IsNullOrWhiteSpace(value))
        {
            return false;
        }

        var trimmed = StripLeadingOutputLabel(value);
        if (string.IsNullOrWhiteSpace(trimmed))
        {
            return false;
        }

        if (string.Equals(trimmed, "true", StringComparison.OrdinalIgnoreCase)
            || string.Equals(trimmed, "false", StringComparison.OrdinalIgnoreCase)
            || LooksLikeGuid(trimmed))
        {
            return false;
        }

        normalized = trimmed;
        return true;
    }

    private static bool LooksLikeGuid(string value)
    {
        return Guid.TryParse(value, out _);
    }

    private static string StripLeadingOutputLabel(string value)
    {
        var normalized = value;

        for (var index = 0; index < 3; index++)
        {
            var withoutPrefix = LeadingOutputLabelRegex.Replace(normalized, string.Empty).TrimStart();
            if (string.Equals(withoutPrefix, normalized, StringComparison.Ordinal))
            {
                break;
            }

            normalized = withoutPrefix;
        }

        return normalized.Trim();
    }
}

internal static class JsonSearch
{
    public static string? FindFirstString(IReadOnlyDictionary<string, JsonElement> payload, params string[] candidateKeys)
    {
        foreach (var key in candidateKeys)
        {
            foreach (var item in payload)
            {
                if (!string.Equals(item.Key, key, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                var value = SearchDeep(item.Value, candidateKeys, 0);
                if (!string.IsNullOrWhiteSpace(value))
                {
                    return value;
                }
            }
        }

        foreach (var item in payload)
        {
            var nested = SearchDeep(item.Value, candidateKeys, 0);
            if (!string.IsNullOrWhiteSpace(nested))
            {
                return nested;
            }
        }

        return null;
    }

    private static string? SearchDeep(JsonElement element, IReadOnlyList<string> candidateKeys, int depth)
    {
        if (depth > 8)
        {
            return null;
        }

        switch (element.ValueKind)
        {
            case JsonValueKind.String:
                return element.GetString();
            case JsonValueKind.Object:
                foreach (var property in element.EnumerateObject())
                {
                    if (!IsCandidate(property.Name, candidateKeys))
                    {
                        continue;
                    }

                    var direct = SearchDeep(property.Value, candidateKeys, depth + 1);
                    if (!string.IsNullOrWhiteSpace(direct))
                    {
                        return direct;
                    }
                }

                foreach (var property in element.EnumerateObject())
                {
                    var nested = SearchDeep(property.Value, candidateKeys, depth + 1);
                    if (!string.IsNullOrWhiteSpace(nested))
                    {
                        return nested;
                    }
                }

                return null;
            case JsonValueKind.Array:
                foreach (var item in element.EnumerateArray())
                {
                    var nested = SearchDeep(item, candidateKeys, depth + 1);
                    if (!string.IsNullOrWhiteSpace(nested))
                    {
                        return nested;
                    }
                }

                return null;
            default:
                return null;
        }
    }

    private static bool IsCandidate(string propertyName, IEnumerable<string> candidateKeys)
    {
        foreach (var key in candidateKeys)
        {
            if (string.Equals(propertyName, key, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }

        return false;
    }
}