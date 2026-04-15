using AIAssistant.Infrastructure.ApiClient;
using AIAssistant.Core.Session;
using AIAssistant.Shared.Contracts.Api;
using Microsoft.Extensions.Logging;

namespace AIAssistant.Core.Conversation;

public sealed class ConversationManager : IConversationManager
{
    private readonly IAiRequestApiClient _apiClient;
    private readonly ISessionManager _sessionManager;
    private readonly ILogger<ConversationManager> _logger;

    public ConversationManager(
        IAiRequestApiClient apiClient,
        ISessionManager sessionManager,
        ILogger<ConversationManager> logger)
    {
        _apiClient = apiClient;
        _sessionManager = sessionManager;
        _logger = logger;
    }

    public Task<ConversationContext> EnsureConversationAsync(
        string sessionId,
        bool forceNew = false,
        CancellationToken cancellationToken = default)
    {
        return EnsureConversationInternalAsync(
            sessionId,
            forceNew,
            allowRecovery: true,
            cancellationToken);
    }

    public Task<SendTurnResult> SendTurnAsync(
        string sessionId,
        string text,
        Action<string>? onPartialResponse = null,
        CancellationToken cancellationToken = default)
    {
        return SendTurnInternalAsync(
            sessionId,
            text,
            onPartialResponse,
            allowRecovery: true,
            cancellationToken);
    }

    private async Task<ConversationContext> EnsureConversationInternalAsync(
        string sessionId,
        bool forceNew,
        bool allowRecovery,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(sessionId))
        {
            throw new ArgumentException("sessionId es obligatorio", nameof(sessionId));
        }

        try
        {
            if (!forceNew)
            {
                var list = await _apiClient.ListConversationsAsync(
                    sessionId,
                    limit: 1,
                    offset: 0,
                    includeArchived: false,
                    autoRecover: true,
                    cancellationToken: cancellationToken);

                var existing = list.Items.FirstOrDefault();
                if (existing is not null)
                {
                    _logger.LogInformation("Conversacion reutilizada: {ConversationId}", existing.Id);
                    return new ConversationContext(sessionId, existing.Id, existing.Title);
                }
            }

            var created = await _apiClient.StartNewConversationAsync(sessionId, autoRecover: true, cancellationToken);
            var createdConversationId = created.ResolveConversationId();

            if (string.IsNullOrWhiteSpace(createdConversationId))
            {
                var listAfterCreate = await _apiClient.ListConversationsAsync(
                    sessionId,
                    limit: 1,
                    offset: 0,
                    includeArchived: false,
                    autoRecover: true,
                    cancellationToken: cancellationToken);

                createdConversationId = listAfterCreate.Items.FirstOrDefault()?.Id;
            }

            if (string.IsNullOrWhiteSpace(createdConversationId))
            {
                throw new InvalidOperationException(
                    "No se pudo resolver conversation_id al crear una nueva conversacion.");
            }

            _logger.LogInformation("Conversacion creada: {ConversationId}", createdConversationId);
            return new ConversationContext(sessionId, createdConversationId, "Nueva conversacion");
        }
        catch (Exception ex) when (allowRecovery && IsMissingSession(ex))
        {
            _logger.LogWarning(ex, "Sesion {SessionId} no encontrada. Reintentando con sesion recuperada.", sessionId);
            var bootstrap = await _sessionManager.EnsureSessionReadyAsync(cancellationToken);
            return await EnsureConversationInternalAsync(
                bootstrap.SessionId,
                forceNew: false,
                allowRecovery: false,
                cancellationToken);
        }
    }

    private async Task<SendTurnResult> SendTurnInternalAsync(
        string sessionId,
        string text,
        Action<string>? onPartialResponse,
        bool allowRecovery,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            throw new ArgumentException("El texto del turno no puede ser vacio", nameof(text));
        }

        try
        {
            if (onPartialResponse is not null)
            {
                try
                {
                    var streamed = await _apiClient.SendMessageStreamAsync(
                        sessionId,
                        new SendMessageRequest
                        {
                            Text = text,
                            AutoRecover = true,
                        },
                        onPartialResponse,
                        cancellationToken);

                    if (!string.IsNullOrWhiteSpace(streamed))
                    {
                        _logger.LogInformation(
                            "Turno enviado por streaming. sessionId={SessionId}, len={Length}",
                            sessionId,
                            streamed.Length);

                        return new SendTurnResult(
                            text,
                            streamed,
                            new SendMessageResponse { Text = streamed })
                        {
                            EffectiveSessionId = sessionId,
                        };
                    }
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "Streaming no disponible. Fallback a /message clasico.");
                }
            }

            var response = await _apiClient.SendMessageAsync(
                sessionId,
                new SendMessageRequest
                {
                    Text = text,
                    AutoRecover = true,
                },
                cancellationToken);

            var assistantText = response.ResolveAssistantText();

            _logger.LogInformation(
                "Turno enviado. sessionId={SessionId}, tieneTextoRespuesta={HasText}",
                sessionId,
                !string.IsNullOrWhiteSpace(assistantText));

            return new SendTurnResult(text, assistantText, response)
            {
                EffectiveSessionId = sessionId,
            };
        }
        catch (Exception ex) when (allowRecovery && IsMissingSession(ex))
        {
            _logger.LogWarning(ex, "Sesion {SessionId} no encontrada al enviar mensaje. Reintentando una vez.", sessionId);

            var bootstrap = await _sessionManager.EnsureSessionReadyAsync(cancellationToken);
            var recoveredSessionId = bootstrap.SessionId;

            await EnsureConversationInternalAsync(
                recoveredSessionId,
                forceNew: false,
                allowRecovery: false,
                cancellationToken);

            var retried = await SendTurnInternalAsync(
                recoveredSessionId,
                text,
                onPartialResponse,
                allowRecovery: false,
                cancellationToken);

            return retried with { EffectiveSessionId = recoveredSessionId };
        }
    }

    private static bool IsMissingSession(Exception exception)
    {
        if (exception is ApiRequestException apiEx)
        {
            if (apiEx.StatusCode == 404)
            {
                return true;
            }

            return apiEx.Body.Contains("session not found", StringComparison.OrdinalIgnoreCase)
                || apiEx.Body.Contains("session", StringComparison.OrdinalIgnoreCase)
                   && apiEx.Body.Contains("not found", StringComparison.OrdinalIgnoreCase);
        }

        var message = exception.Message;
        return message.Contains("session not found", StringComparison.OrdinalIgnoreCase)
            || message.Contains("Status=404", StringComparison.OrdinalIgnoreCase);
    }
}