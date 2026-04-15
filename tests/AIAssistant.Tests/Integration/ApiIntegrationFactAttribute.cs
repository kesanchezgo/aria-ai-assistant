using Xunit;

namespace AIAssistant.Tests.Integration;

[AttributeUsage(AttributeTargets.Method, AllowMultiple = false)]
public sealed class ApiIntegrationFactAttribute : FactAttribute
{
    public const string RunIntegrationEnv = "AI_ASSISTANT_RUN_INTEGRATION_TESTS";

    public ApiIntegrationFactAttribute()
    {
        if (!IsEnabled(Environment.GetEnvironmentVariable(RunIntegrationEnv)))
        {
            Skip = $"Set {RunIntegrationEnv}=true to run API smoke tests.";
        }
    }

    internal static bool IsEnabled(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return false;
        }

        return string.Equals(value, "true", StringComparison.OrdinalIgnoreCase)
            || string.Equals(value, "1", StringComparison.OrdinalIgnoreCase)
            || string.Equals(value, "yes", StringComparison.OrdinalIgnoreCase);
    }
}
