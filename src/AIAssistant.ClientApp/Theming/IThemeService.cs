namespace AIAssistant.ClientApp.Theming;

public interface IThemeService
{
    string CurrentSelection { get; }

    string CurrentEffective { get; }

    void Apply(string? mode);
}
