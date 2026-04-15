using AIAssistant.Shared.Contracts.Api;

namespace AIAssistant.Core.Conversation;

public sealed record ConversationContext(
    string SessionId,
    string ConversationId,
    string Title);

public sealed record SendTurnResult(
    string RequestText,
    string? AssistantText,
    SendMessageResponse RawResponse)
{
    public string? EffectiveSessionId { get; init; }
}