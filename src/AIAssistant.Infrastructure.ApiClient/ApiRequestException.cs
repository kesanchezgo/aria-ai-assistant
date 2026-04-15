namespace AIAssistant.Infrastructure.ApiClient;

public sealed class ApiRequestException : Exception
{
    public ApiRequestException(string route, int statusCode, string body, bool isTransient)
        : base($"Error HTTP en {route}. Status={statusCode}. Body={body}")
    {
        Route = route;
        StatusCode = statusCode;
        Body = body;
        IsTransient = isTransient;
    }

    public string Route { get; }

    public int StatusCode { get; }

    public string Body { get; }

    public bool IsTransient { get; }
}
