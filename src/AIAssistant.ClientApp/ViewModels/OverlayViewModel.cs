using System.Collections.ObjectModel;
using System.Windows;
using AIAssistant.UI.Overlay;
using CommunityToolkit.Mvvm.ComponentModel;

namespace AIAssistant.ClientApp.ViewModels;

public partial class OverlayViewModel : ObservableObject, IDisposable
{
    private readonly OverlayStateStore _overlayStore;

    [ObservableProperty]
    private string statusText = "Sin mensajes";

    [ObservableProperty]
    private bool statusLineVisible;

    [ObservableProperty]
    private double overlayWindowOpacity = OverlayPreferences.Default.WindowOpacity;

    [ObservableProperty]
    private double messageFontSize = OverlayPreferences.Default.MessageFontSize;

    [ObservableProperty]
    private bool roleColorsEnabled = OverlayPreferences.Default.EnableRoleColors;

    [ObservableProperty]
    private bool animationsEnabled = OverlayPreferences.Default.EnableAnimations;

    [ObservableProperty]
    private bool waitingIndicatorEnabled = OverlayPreferences.Default.ShowWaitingIndicator;

    [ObservableProperty]
    private bool waitingForResponse;

    [ObservableProperty]
    private string overlayDockSide = OverlayPreferences.DockSideRight;

    public bool IsDockedRight => string.Equals(OverlayDockSide, OverlayPreferences.DockSideRight, StringComparison.Ordinal);

    public OverlayViewModel(OverlayStateStore overlayStore)
    {
        _overlayStore = overlayStore;
        _overlayStore.StateChanged += OnStoreStateChanged;

        RefreshFromStore();
    }

    public ObservableCollection<OverlayEntry> Messages { get; } = new();

    public void Dispose()
    {
        _overlayStore.StateChanged -= OnStoreStateChanged;
    }

    private void OnStoreStateChanged(object? sender, EventArgs e)
    {
        var dispatcher = Application.Current?.Dispatcher;
        if (dispatcher is null || dispatcher.CheckAccess())
        {
            RefreshFromStore();
            return;
        }

        _ = dispatcher.InvokeAsync(RefreshFromStore);
    }

    private void RefreshFromStore()
    {
        var snapshot = _overlayStore.Messages;
        SyncMessages(snapshot);

        var preferences = _overlayStore.Preferences;
        OverlayWindowOpacity = preferences.WindowOpacity;
        MessageFontSize = preferences.MessageFontSize;
        RoleColorsEnabled = preferences.EnableRoleColors;
        AnimationsEnabled = preferences.EnableAnimations;
        WaitingIndicatorEnabled = preferences.ShowWaitingIndicator;
        OverlayDockSide = OverlayPreferences.NormalizeDockSide(preferences.DockSide);

        WaitingForResponse = _overlayStore.IsWaitingForResponse;
        var processStatus = _overlayStore.ProcessStatusText;
        if (!string.IsNullOrWhiteSpace(processStatus))
        {
            StatusText = processStatus;
            StatusLineVisible = true;
            return;
        }

        var latest = snapshot.LastOrDefault();
        StatusText = latest is null
            ? "Sin mensajes"
            : $"Ultima actualizacion: {latest.Timestamp:HH:mm:ss}";
        StatusLineVisible = latest is not null || WaitingForResponse;
    }

    private void SyncMessages(IReadOnlyList<OverlayEntry> snapshot)
    {
        while (Messages.Count > snapshot.Count)
        {
            Messages.RemoveAt(Messages.Count - 1);
        }

        for (var index = 0; index < snapshot.Count; index++)
        {
            var incoming = snapshot[index];

            if (index >= Messages.Count)
            {
                Messages.Add(incoming);
                continue;
            }

            if (!Equals(Messages[index], incoming))
            {
                Messages[index] = incoming;
            }
        }
    }

    partial void OnOverlayDockSideChanged(string value)
    {
        OnPropertyChanged(nameof(IsDockedRight));
    }
}