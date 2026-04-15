using System.Windows;
using AIAssistant.ClientApp.ViewModels;

namespace AIAssistant.ClientApp.Services;

public sealed class OverlayWindowService : IOverlayWindowService
{
    private readonly OverlayViewModel _overlayViewModel;

    private OverlayWindow? _window;

    public OverlayWindowService(OverlayViewModel overlayViewModel)
    {
        _overlayViewModel = overlayViewModel;
    }

    public bool IsVisible => _window?.IsVisible == true;

    public void Show()
    {
        RunOnUiThread(() =>
        {
            if (_window is null)
            {
                _window = new OverlayWindow(_overlayViewModel);
                _window.Closed += (_, _) => _window = null;
            }

            if (!_window.IsVisible)
            {
                _window.Show();
            }

            _window.Topmost = true;
            _window.Activate();
        });
    }

    public void Hide()
    {
        RunOnUiThread(() =>
        {
            if (_window is not null && _window.IsVisible)
            {
                _window.Hide();
            }
        });
    }

    public void Toggle()
    {
        if (IsVisible)
        {
            Hide();
            return;
        }

        Show();
    }

    private static void RunOnUiThread(Action action)
    {
        var dispatcher = Application.Current?.Dispatcher;
        if (dispatcher is null || dispatcher.CheckAccess())
        {
            action();
            return;
        }

        dispatcher.Invoke(action);
    }
}