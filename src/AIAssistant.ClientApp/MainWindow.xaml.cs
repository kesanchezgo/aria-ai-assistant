using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using AIAssistant.ClientApp.Configuration;
using AIAssistant.ClientApp.Theming;
using AIAssistant.ClientApp.ViewModels;
using AIAssistant.UI.Overlay;

namespace AIAssistant.ClientApp;

public partial class MainWindow : Window
{
    private const int WmHotKey = 0x0312;

    private const int HotkeyIdToggleOverlay = 0xA110;
    private const int HotkeyIdToggleListening = 0xA111;

    private const uint ModControl = 0x0002;
    private const uint ModShift = 0x0004;
    private const uint ModNoRepeat = 0x4000;

    private readonly MainViewModel _viewModel;
    private readonly IAppSettingsEditor _appSettingsEditor;
    private readonly IThemeService _themeService;
    private readonly OverlayStateStore _overlayStore;
    private HwndSource? _source;

    public MainWindow(
        MainViewModel viewModel,
        IAppSettingsEditor appSettingsEditor,
        IThemeService themeService,
        OverlayStateStore overlayStore)
    {
        InitializeComponent();
        _viewModel = viewModel;
        _appSettingsEditor = appSettingsEditor;
        _themeService = themeService;
        _overlayStore = overlayStore;
        DataContext = _viewModel;

        Loaded += OnLoaded;
        SourceInitialized += OnSourceInitialized;
        Closed += OnClosed;
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        Loaded -= OnLoaded;

        var snapshot = _appSettingsEditor.Load();
        ApplyMainWindowPlacement(snapshot.OverlayDockSide);

        if (WindowState == WindowState.Minimized)
        {
            WindowState = WindowState.Normal;
        }

        Activate();
        Topmost = true;
        Topmost = false;
        Focus();

        _viewModel.ApiStatus = "Listo para iniciar. Pulsa 'Reiniciar sesion' cuando el backend tenga una sesion valida.";
        await Task.CompletedTask;
    }

    private void OnSourceInitialized(object? sender, EventArgs e)
    {
        ApplyTitleBarTheme();

        var helper = new WindowInteropHelper(this);
        _source = HwndSource.FromHwnd(helper.Handle);
        _source?.AddHook(WndProc);

        RegisterHotKey(
            helper.Handle,
            HotkeyIdToggleOverlay,
            ModControl | ModShift | ModNoRepeat,
            (uint)KeyInterop.VirtualKeyFromKey(Key.O));

        RegisterHotKey(
            helper.Handle,
            HotkeyIdToggleListening,
            ModControl | ModShift | ModNoRepeat,
            (uint)KeyInterop.VirtualKeyFromKey(Key.S));
    }

    private void OnClosed(object? sender, EventArgs e)
    {
        var helper = new WindowInteropHelper(this);
        if (helper.Handle != IntPtr.Zero)
        {
            UnregisterHotKey(helper.Handle, HotkeyIdToggleOverlay);
            UnregisterHotKey(helper.Handle, HotkeyIdToggleListening);
        }

        if (_source is not null)
        {
            _source.RemoveHook(WndProc);
            _source = null;
        }

        _viewModel.Dispose();
    }

    private void OnOpenSettingsClick(object sender, RoutedEventArgs e)
    {
        try
        {
            var snapshot = _appSettingsEditor.Load();
            var dialog = new AppSettingsWindow(snapshot, _themeService)
            {
                Owner = this,
            };

            var result = dialog.ShowDialog();
            if (result != true || dialog.ResultSnapshot is null)
            {
                return;
            }

            _appSettingsEditor.Save(dialog.ResultSnapshot);
            _themeService.Apply(dialog.ResultSnapshot.AppearanceTheme);
            ApplyTitleBarTheme();
            ApplyOverlayPreferences(dialog.ResultSnapshot);
            ApplyMainWindowPlacement(dialog.ResultSnapshot.OverlayDockSide);
            _viewModel.ApiStatus = "Configuracion guardada. Tema y overlay aplicados en vivo. Reinicia solo para API/STT/audio.";

            MessageBox.Show(
                this,
                "Configuracion guardada correctamente.\n\n" +
                "Tema y overlay aplicados inmediatamente.\n" +
                "Para aplicar API, STT y audio globalmente, reinicia la aplicacion.\n\n" +
                $"Archivo actualizado: {_appSettingsEditor.SettingsFilePath}",
                "Configuracion",
                MessageBoxButton.OK,
                MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                this,
                $"No se pudo guardar la configuracion.\n\nDetalle: {ex.Message}",
                "Configuracion",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
        }
    }

    private IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (msg != WmHotKey)
        {
            return IntPtr.Zero;
        }

        var hotkeyId = wParam.ToInt32();
        if (hotkeyId == HotkeyIdToggleOverlay)
        {
            _viewModel.ToggleOverlayCommand.Execute(null);
            handled = true;
            return IntPtr.Zero;
        }

        if (hotkeyId == HotkeyIdToggleListening)
        {
            if (_viewModel.IsListening)
            {
                _ = _viewModel.StopListeningCommand.ExecuteAsync(null);
            }
            else
            {
                _ = _viewModel.StartListeningCommand.ExecuteAsync(null);
            }

            handled = true;
        }

        return IntPtr.Zero;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool UnregisterHotKey(IntPtr hWnd, int id);

    private void ApplyTitleBarTheme()
    {
        var useDarkTitleBar = string.Equals(_themeService.CurrentEffective, "Dark", StringComparison.Ordinal);
        WindowThemeHelper.TryApplyTitleBarTheme(this, useDarkTitleBar);
    }

    private void ApplyOverlayPreferences(AppSettingsSnapshot snapshot)
    {
        _overlayStore.ApplyPreferences(
            new OverlayPreferences(
                WindowOpacity: snapshot.OverlayOpacity,
                MessageFontSize: snapshot.OverlayMessageFontSize,
                MaxMessages: snapshot.OverlayMaxMessages,
                EnableAnimations: snapshot.OverlayEnableAnimations,
                EnableRoleColors: snapshot.OverlayEnableRoleColors,
                ShowWaitingIndicator: snapshot.OverlayShowWaitingIndicator,
                DockSide: snapshot.OverlayDockSide));
    }

    private void ApplyMainWindowPlacement(string overlayDockSide)
    {
        var normalizedDock = OverlayPreferences.NormalizeDockSide(overlayDockSide);
        var workArea = SystemParameters.WorkArea;

        Width = Math.Min(980, Math.Max(MinWidth, workArea.Width * 0.62));
        Height = Math.Min(760, Math.Max(MinHeight, workArea.Height * 0.9));

        Left = string.Equals(normalizedDock, OverlayPreferences.DockSideRight, StringComparison.Ordinal)
            ? workArea.Left + 20
            : workArea.Right - Width - 20;
        Top = Math.Max(workArea.Top + 18, workArea.Top + (workArea.Height - Height) * 0.08);

    }
}