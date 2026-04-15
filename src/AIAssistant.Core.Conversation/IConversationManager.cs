namespace AIAssistant.Core.Conversation;

public interface IConversationManager
{
    Task<ConversationContext> EnsureConversationAsync(
        string sessionId,
        bool forceNew = false,
        CancellationToken cancellationToken = default);

    Task<SendTurnResult> SendTurnAsync(
        string sessionId,
        string text,
        Action<string>? onPartialResponse = null,
        CancellationToken cancellationToken = default);
}