namespace AIAssistant.ClientApp.Services;

public interface IOverlayWindowService
{
    bool IsVisible { get; }

    void Show();

    void Hide();

    void Toggle();
}