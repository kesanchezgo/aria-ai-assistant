using System.Net.Http;
using System.Diagnostics;
using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Media;
using AIAssistant.ClientApp.Configuration;
using AIAssistant.ClientApp.Theming;
using AIAssistant.Core.Transcription;

namespace AIAssistant.ClientApp;

public partial class AppSettingsWindow : Window
{
    private AppSettingsDialogModel _model;
    private readonly IThemeService _themeService;
    private readonly string _originalThemeSelection;

    public AppSettingsWindow(AppSettingsSnapshot snapshot, IThemeService themeService)
    {
        InitializeComponent();
        _themeService = themeService;
        _originalThemeSelection = themeService.CurrentSelection;
        _model = AppSettingsDialogModel.FromSnapshot(snapshot);
        DataContext = _model;
        SetConnectionStatus(string.Empty, GetStatusBrush("Brush.TextMuted", Brushes.Gray));
        SetLocalSttStatus(string.Empty, GetStatusBrush("Brush.TextMuted", Brushes.Gray));
        SourceInitialized += OnSourceInitialized;
    }

    public AppSettingsSnapshot? ResultSnapshot { get; private set; }

    private async void OnTestApiConnectionClick(object sender, RoutedEventArgs e)
    {
        if (!Uri.TryCreate(_model.ApiBaseUrl?.Trim(), UriKind.Absolute, out var baseUri))
        {
            SetConnectionStatus("Base URL invalida.", GetStatusBrush("Brush.StatusError", Brushes.OrangeRed));
            return;
        }

        TestApiButton.IsEnabled = false;
        SetConnectionStatus("Probando conexion...", GetStatusBrush("Brush.StatusInfo", Brushes.SteelBlue));

        try
        {
            var healthUri = new Uri(baseUri, "health");
            var sessionsUri = new Uri(baseUri, "sessions");

            using var httpClient = new HttpClient
            {
                Timeout = TimeSpan.FromSeconds(6),
            };

            using var response = await httpClient.GetAsync(healthUri);
            var body = await response.Content.ReadAsStringAsync();

            if (!response.IsSuccessStatusCode)
            {
                SetConnectionStatus($"Fallo HTTP {(int)response.StatusCode}.", GetStatusBrush("Brush.StatusError", Brushes.OrangeRed));
                return;
            }

            var ok = false;
            try
            {
                using var doc = JsonDocument.Parse(body);
                if (doc.RootElement.TryGetProperty("ok", out var okNode)
                    && okNode.ValueKind == JsonValueKind.True)
                {
                    ok = true;
                }
            }
            catch
            {
                // Si no es JSON valido, igual hubo respuesta 200.
            }

            if (!ok)
            {
                SetConnectionStatus("Respuesta HTTP 200 recibida en /health.", GetStatusBrush("Brush.StatusSuccess", Brushes.ForestGreen));
                return;
            }

            using var sessionsResponse = await httpClient.GetAsync(sessionsUri);
            if (!sessionsResponse.IsSuccessStatusCode)
            {
                SetConnectionStatus("Health OK. No se pudo consultar /sessions.", GetStatusBrush("Brush.StatusWarning", Brushes.Goldenrod));
                return;
            }

            var sessionsBody = await sessionsResponse.Content.ReadAsStringAsync();
            var sessionsCount = ReadSessionsCount(sessionsBody);

            if (sessionsCount < 0)
            {
                SetConnectionStatus("Health OK. /sessions respondio, pero no se pudo leer count.", GetStatusBrush("Brush.StatusInfo", Brushes.SteelBlue));
                return;
            }

            if (sessionsCount == 0)
            {
                SetConnectionStatus("Health OK. Sesiones activas: 0 (backend disponible, sin sesion cargada).", GetStatusBrush("Brush.StatusWarning", Brushes.Goldenrod));
                return;
            }

            SetConnectionStatus($"Health OK. Sesiones activas: {sessionsCount}.", GetStatusBrush("Brush.StatusSuccess", Brushes.ForestGreen));
        }
        catch (Exception ex)
        {
            SetConnectionStatus($"No se pudo conectar: {ex.Message}", GetStatusBrush("Brush.StatusError", Brushes.OrangeRed));
        }
        finally
        {
            TestApiButton.IsEnabled = true;
        }
    }

    private void OnResetDefaultsClick(object sender, RoutedEventArgs e)
    {
        _model = AppSettingsDialogModel.FromSnapshot(new AppSettingsSnapshot());
        DataContext = _model;
        _themeService.Apply(_model.AppearanceTheme);
        SetConnectionStatus("Defaults cargados. Aun falta guardar cambios.", GetStatusBrush("Brush.StatusInfo", Brushes.SteelBlue));
        SetLocalSttStatus(string.Empty, GetStatusBrush("Brush.TextMuted", Brushes.Gray));
    }

    private async void OnTestLocalSttClick(object sender, RoutedEventArgs e)
    {
        var engine = TranscriptionOptions.NormalizeEngine(_model.TranscriptionEngine);
        if (!string.Equals(engine, TranscriptionOptions.EngineWhisperLocal, StringComparison.Ordinal))
        {
            SetLocalSttStatus("Selecciona WhisperLocal para esta prueba.", GetStatusBrush("Brush.StatusWarning", Brushes.Goldenrod));
            return;
        }

        var executablePath = ResolveRuntimePath(_model.TranscriptionWhisperExecutablePath);
        var modelPath = ResolveRuntimePath(_model.TranscriptionWhisperModelPath);

        if (!File.Exists(executablePath))
        {
            SetLocalSttStatus($"No existe whisper-cli: {executablePath}", GetStatusBrush("Brush.StatusError", Brushes.OrangeRed));
            return;
        }

        if (!File.Exists(modelPath))
        {
            SetLocalSttStatus($"No existe modelo Whisper: {modelPath}", GetStatusBrush("Brush.StatusError", Brushes.OrangeRed));
            return;
        }

        TestLocalSttButton.IsEnabled = false;
        SetLocalSttStatus("Probando whisper-cli local...", GetStatusBrush("Brush.StatusInfo", Brushes.SteelBlue));

        var modelSizeMb = new FileInfo(modelPath).Length / (1024d * 1024d);

        Process? process = null;
        try
        {
            process = new Process
            {
                StartInfo = new ProcessStartInfo
                {
                    FileName = executablePath,
                    UseShellExecute = false,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    CreateNoWindow = true,
                    WorkingDirectory = Path.GetDirectoryName(executablePath) ?? AppContext.BaseDirectory,
                },
                EnableRaisingEvents = false,
            };

            process.StartInfo.ArgumentList.Add("--help");

            process.Start();
            var stdoutTask = process.StandardOutput.ReadToEndAsync();
            var stderrTask = process.StandardError.ReadToEndAsync();

            var completed = process.WaitForExit(8000);
            if (!completed)
            {
                TryKillProcess(process);
                SetLocalSttStatus("whisper-cli tardo demasiado en responder (>8s).", GetStatusBrush("Brush.StatusWarning", Brushes.Goldenrod));
                return;
            }

            var stdout = await stdoutTask;
            var stderr = await stderrTask;

            if (process.ExitCode == 0)
            {
                SetLocalSttStatus(
                    $"Whisper local OK. Modelo detectado ({modelSizeMb:0} MB).",
                    GetStatusBrush("Brush.StatusSuccess", Brushes.ForestGreen));
                return;
            }

            var detail = FirstNonEmptyLine(stderr) ?? FirstNonEmptyLine(stdout) ?? $"ExitCode {process.ExitCode}";
            SetLocalSttStatus(
                $"whisper-cli respondio pero devolvio error: {detail}",
                GetStatusBrush("Brush.StatusWarning", Brushes.Goldenrod));
        }
        catch (Exception ex)
        {
            SetLocalSttStatus($"Fallo de prueba STT local: {ex.Message}", GetStatusBrush("Brush.StatusError", Brushes.OrangeRed));
        }
        finally
        {
            TestLocalSttButton.IsEnabled = true;
            process?.Dispose();
        }
    }

    private void OnThemeSelectionChanged(object sender, System.Windows.Controls.SelectionChangedEventArgs e)
    {
        if (_model is null)
        {
            return;
        }

        _themeService.Apply(_model.AppearanceTheme);
        ApplyTitleBarTheme();
    }

    private void OnSourceInitialized(object? sender, EventArgs e)
    {
        SourceInitialized -= OnSourceInitialized;
        ApplyTitleBarTheme();
    }

    private void OnSaveClick(object sender, RoutedEventArgs e)
    {
        if (!_model.TryBuildSnapshot(out var snapshot, out var error))
        {
            MessageBox.Show(
                this,
                error,
                "Validacion de configuracion",
                MessageBoxButton.OK,
                MessageBoxImage.Warning);
            return;
        }

        ResultSnapshot = snapshot;
        DialogResult = true;
    }

    protected override void OnClosed(EventArgs e)
    {
        if (DialogResult != true)
        {
            _themeService.Apply(_originalThemeSelection);
        }

        base.OnClosed(e);
    }

    private void SetConnectionStatus(string text, Brush brush)
    {
        ApiConnectionStatusText.Text = text;
        ApiConnectionStatusText.Foreground = brush;
    }

    private void SetLocalSttStatus(string text, Brush brush)
    {
        LocalSttStatusText.Text = text;
        LocalSttStatusText.Foreground = brush;
    }

    private static Brush GetStatusBrush(string key, Brush fallback)
    {
        if (Application.Current?.Resources[key] is Brush brush)
        {
            return brush;
        }

        return fallback;
    }

    private static int ReadSessionsCount(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.TryGetProperty("count", out var countNode)
                && countNode.TryGetInt32(out var count))
            {
                return count;
            }
        }
        catch
        {
            // Si no se puede parsear, devolvemos -1 como desconocido.
        }

        return -1;
    }

    private static string ResolveRuntimePath(string? path)
    {
        if (string.IsNullOrWhiteSpace(path))
        {
            return string.Empty;
        }

        var cleanPath = path.Trim();
        if (Path.IsPathRooted(cleanPath))
        {
            return cleanPath;
        }

        return Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, cleanPath));
    }

    private static string? FirstNonEmptyLine(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return null;
        }

        return text
            .Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries)
            .Select(static line => line.Trim())
            .FirstOrDefault(static line => !string.IsNullOrWhiteSpace(line));
    }

    private static void TryKillProcess(Process process)
    {
        try
        {
            if (!process.HasExited)
            {
                process.Kill(entireProcessTree: true);
            }
        }
        catch
        {
            // Ignoramos fallos de cierre de proceso externo.
        }
    }

    private void ApplyTitleBarTheme()
    {
        var useDarkTitleBar = string.Equals(_themeService.CurrentEffective, "Dark", StringComparison.Ordinal);
        WindowThemeHelper.TryApplyTitleBarTheme(this, useDarkTitleBar);
    }
}
