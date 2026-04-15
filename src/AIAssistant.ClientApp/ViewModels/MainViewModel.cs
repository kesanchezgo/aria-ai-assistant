using System.Collections.ObjectModel;
using System.Diagnostics;
using System.IO;
using System.Media;
using System.Text;
using System.Windows;
using AIAssistant.ClientApp.Diagnostics;
using AIAssistant.ClientApp.Services;
using AIAssistant.Core.Audio;
using AIAssistant.Core.Conversation;
using AIAssistant.Core.Prompting;
using AIAssistant.Core.Session;
using AIAssistant.Core.Transcription;
using AIAssistant.Shared.Contracts.Diagnostics;
using AIAssistant.Shared.Contracts.Profiles;
using AIAssistant.UI.Overlay;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Microsoft.Extensions.Logging;

namespace AIAssistant.ClientApp.ViewModels;

public partial class MainViewModel : ObservableObject, IDisposable
{
    private static readonly Lazy<SoundPlayer?> AssistantReplySoundPlayer = new(CreateAssistantReplySoundPlayer);

    private readonly ISessionManager _sessionManager;
    private readonly IConversationManager _conversationManager;
    private readonly PromptPolicyService _promptPolicy;
    private readonly IAudioCaptureService _audioCaptureService;
    private readonly AudioTurnDetector _audioTurnDetector;
    private readonly IAudioTranscriptionService _transcriptionService;
    private readonly ITranscriptNormalizer _transcriptNormalizer;
    private readonly SessionHealthOptions _sessionHealthOptions;
    private readonly LatencyTracker _latencyTracker;
    private readonly IDiagnosticsExportService _diagnosticsExportService;
    private readonly IOverlayWindowService _overlayWindowService;
    private readonly OverlayStateStore _overlayStore;
    private readonly ILogger<MainViewModel> _logger;

    private readonly SemaphoreSlim _turnLock = new(1, 1);
    private CancellationTokenSource? _watchdogCts;

    [ObservableProperty]
    private string apiStatus = "No inicializado";

    [ObservableProperty]
    private string sessionId = string.Empty;

    [ObservableProperty]
    private string conversationId = string.Empty;

    [ObservableProperty]
    private string inputText = string.Empty;

    [ObservableProperty]
    private bool isBusy;

    [ObservableProperty]
    private bool isListening;

    [ObservableProperty]
    private bool useMicrophoneCapture;

    [ObservableProperty]
    private string listeningStatus = "Detenido";

    [ObservableProperty]
    private string overlayStatus = "Overlay oculto";

    [ObservableProperty]
    private string watchdogStatus = "Watchdog inactivo";

    [ObservableProperty]
    private string latencySummary = "Latencia: sin muestras";

    [ObservableProperty]
    private int latencySampleCount;

    [ObservableProperty]
    private string lastExportPath = string.Empty;

    [ObservableProperty]
    private ProfileMode selectedMode = ProfileMode.InterviewAssistedEs;

    public MainViewModel(
        ISessionManager sessionManager,
        IConversationManager conversationManager,
        PromptPolicyService promptPolicy,
        IAudioCaptureService audioCaptureService,
        AudioTurnDetector audioTurnDetector,
        IAudioTranscriptionService transcriptionService,
        ITranscriptNormalizer transcriptNormalizer,
        SessionHealthOptions sessionHealthOptions,
        LatencyTracker latencyTracker,
        IDiagnosticsExportService diagnosticsExportService,
        IOverlayWindowService overlayWindowService,
        OverlayStateStore overlayStore,
        ILogger<MainViewModel> logger)
    {
        _sessionManager = sessionManager;
        _conversationManager = conversationManager;
        _promptPolicy = promptPolicy;
        _audioCaptureService = audioCaptureService;
        _audioTurnDetector = audioTurnDetector;
        _transcriptionService = transcriptionService;
        _transcriptNormalizer = transcriptNormalizer;
        _sessionHealthOptions = sessionHealthOptions;
        _latencyTracker = latencyTracker;
        _diagnosticsExportService = diagnosticsExportService;
        _overlayWindowService = overlayWindowService;
        _overlayStore = overlayStore;
        _logger = logger;

        _audioCaptureService.ChunkCaptured += OnAudioChunkCaptured;
        _overlayStore.StateChanged += OnOverlayStateChanged;

        ModeOptions = ProfileCatalog.AllModes
            .Select(mode => new ModeOption(mode, mode.ToLabel()))
            .ToArray();

        InitializeCommand = new AsyncRelayCommand(InitializeAsync, () => !IsBusy);
        SendTurnCommand = new AsyncRelayCommand(SendTurnAsync, CanSendTurn);
        StartListeningCommand = new AsyncRelayCommand(StartListeningAsync, CanStartListening);
        StopListeningCommand = new AsyncRelayCommand(StopListeningAsync, CanStopListening);
        ToggleOverlayCommand = new RelayCommand(ToggleOverlay);
        ClearHistoryCommand = new RelayCommand(ClearHistory);
        ExportMetricsJsonCommand = new AsyncRelayCommand(ExportMetricsJsonAsync, CanExportMetrics);
        ExportMetricsCsvCommand = new AsyncRelayCommand(ExportMetricsCsvAsync, CanExportMetrics);
    }

    public ObservableCollection<OverlayEntry> Messages { get; } = new();

    public ObservableCollection<LatencySample> RecentLatencies { get; } = new();

    public IReadOnlyList<ModeOption> ModeOptions { get; }

    public IAsyncRelayCommand InitializeCommand { get; }

    public IAsyncRelayCommand SendTurnCommand { get; }

    public IAsyncRelayCommand StartListeningCommand { get; }

    public IAsyncRelayCommand StopListeningCommand { get; }

    public IRelayCommand ToggleOverlayCommand { get; }

    public IRelayCommand ClearHistoryCommand { get; }

    public IAsyncRelayCommand ExportMetricsJsonCommand { get; }

    public IAsyncRelayCommand ExportMetricsCsvCommand { get; }

    public string ActiveToneSummary
    {
        get
        {
            var tone = ProfileCatalog.GetTone(SelectedMode);
            return string.Join(
                " | ",
                $"Preset {tone.Preset}",
                $"Warm {tone.Warm}",
                $"Enthusiastic {tone.Enthusiastic}",
                $"Headers & Lists {tone.HeadersAndLists}",
                $"Emoji {tone.Emoji}");
        }
    }

    public void Dispose()
    {
        _audioCaptureService.ChunkCaptured -= OnAudioChunkCaptured;
        _overlayStore.StateChanged -= OnOverlayStateChanged;
        StopWatchdogLoop();
        _ = _audioCaptureService.StopAsync();
    }

    partial void OnIsBusyChanged(bool value)
    {
        InitializeCommand.NotifyCanExecuteChanged();
        SendTurnCommand.NotifyCanExecuteChanged();
        StartListeningCommand.NotifyCanExecuteChanged();
        StopListeningCommand.NotifyCanExecuteChanged();
        ExportMetricsJsonCommand.NotifyCanExecuteChanged();
        ExportMetricsCsvCommand.NotifyCanExecuteChanged();
    }

    partial void OnInputTextChanged(string value)
    {
        SendTurnCommand.NotifyCanExecuteChanged();
    }

    partial void OnSessionIdChanged(string value)
    {
        SendTurnCommand.NotifyCanExecuteChanged();
    }

    partial void OnIsListeningChanged(bool value)
    {
        StartListeningCommand.NotifyCanExecuteChanged();
        StopListeningCommand.NotifyCanExecuteChanged();
    }

    partial void OnLatencySampleCountChanged(int value)
    {
        ExportMetricsJsonCommand.NotifyCanExecuteChanged();
        ExportMetricsCsvCommand.NotifyCanExecuteChanged();
    }

    partial void OnSelectedModeChanged(ProfileMode value)
    {
        OnPropertyChanged(nameof(ActiveToneSummary));
        ApiStatus = $"Perfil activo: {value.ToLabel()}";
    }

    private bool CanSendTurn()
    {
        return !IsBusy
            && !string.IsNullOrWhiteSpace(InputText)
            && !string.IsNullOrWhiteSpace(SessionId);
    }

    private bool CanStartListening()
    {
        return !IsBusy && !IsListening;
    }

    private bool CanStopListening()
    {
        return !IsBusy && IsListening;
    }

    private bool CanExportMetrics()
    {
        return !IsBusy && _latencyTracker.Samples.Count > 0;
    }

    private async Task InitializeAsync()
    {
        if (IsBusy)
        {
            return;
        }

        IsBusy = true;

        try
        {
            var bootstrap = await _sessionManager.EnsureSessionReadyAsync();
            SessionId = bootstrap.SessionId;

            var conversation = await _conversationManager.EnsureConversationAsync(bootstrap.SessionId);
            ConversationId = conversation.ConversationId;

            ApiStatus = $"Conectado en modo {bootstrap.Status.Mode ?? "desconocido"}";

            _overlayStore.Clear();
            AddMessage("Sistema", "Sesion inicializada y lista para enviar turnos.", highlight: false);
            SetOverlayProcessStatus(string.Empty);

            _overlayWindowService.Show();
            OverlayStatus = "Overlay visible";
            WatchdogStatus = "Watchdog activo";

            StartWatchdogLoop();
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error inicializando la app");

            if (LooksLikeMissingBootstrapFlow(ex.Message))
            {
                ApiStatus = "Health OK, pero sesiones activas: 0. Importa bundle o ejecuta bootstrap con NDJSON.";
                if (Messages.Count == 0)
                {
                    AddMessage(
                        "Sistema",
                        "No es un error de disponibilidad: backend disponible, pero sin sesion activa (sessions=0). " +
                        "Configura Api.SessionBundlePath para import automatico o usa bootstrap NDJSON y luego pulsa 'Reiniciar sesion'.",
                        highlight: false);
                }
            }
            else
            {
                ApiStatus = "Error al inicializar conexion con API";
                AddMessage("Sistema", ex.Message, highlight: true);
            }
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task SendTurnAsync()
    {
        if (IsBusy)
        {
            return;
        }

        if (string.IsNullOrWhiteSpace(SessionId))
        {
            await InitializeAsync();
            if (string.IsNullOrWhiteSpace(SessionId))
            {
                return;
            }
        }

        var rawInput = InputText.Trim();
        if (string.IsNullOrWhiteSpace(rawInput))
        {
            return;
        }

        IsBusy = true;
        InputText = string.Empty;
        var totalSw = Stopwatch.StartNew();

        try
        {
            var health = await _sessionManager.EnsureSessionHealthAsync(SessionId);
            WatchdogStatus = $"Watchdog: {(health.Healthy ? "OK" : "Degradado")} ({health.BearerSecondsLeft}s)";

            AddMessage("Tu", rawInput, highlight: false);
            SetOverlayWaiting(true);
            SetOverlayProcessStatus("Enviando a la IA...");
            SetOverlayProcessStatus("Esperando respuesta de la IA...");

            var payload = _promptPolicy.BuildPrompt(SelectedMode, rawInput);
            var streamingBuilder = new StringBuilder();
            var waitingCleared = 0;

            void OnPartial(string chunk)
            {
                if (string.IsNullOrWhiteSpace(chunk))
                {
                    return;
                }

                if (Interlocked.CompareExchange(ref waitingCleared, 1, 0) == 0)
                {
                    SetOverlayWaiting(false);
                    SetOverlayProcessStatus("Recibiendo respuesta de la IA...");
                }

                lock (streamingBuilder)
                {
                    streamingBuilder.Append(chunk);
                    var partial = streamingBuilder.ToString();
                    _ = RunOnUiAsync(() =>
                    {
                        UpsertMessage("IA", partial, highlight: true);
                        ApiStatus = "Recibiendo respuesta en streaming...";
                    });
                }
            }

            var apiSw = Stopwatch.StartNew();
            var result = await _conversationManager.SendTurnAsync(SessionId, payload, OnPartial);
            apiSw.Stop();

            await SynchronizeRecoveredSessionAsync(result.EffectiveSessionId);

            var assistantText = result.AssistantText;
            if (string.IsNullOrWhiteSpace(assistantText))
            {
                assistantText = "No se pudo extraer texto de respuesta. Revisa el contrato de /message.";
            }

            var renderSw = Stopwatch.StartNew();
            UpsertMessage("IA", assistantText, highlight: true);
            PlayAssistantReplySound();
            renderSw.Stop();

            totalSw.Stop();
            RegisterLatencySample(
                new LatencySample(
                    Source: "manual",
                    SttMs: 0,
                    ApiMs: apiSw.Elapsed.TotalMilliseconds,
                    RenderMs: renderSw.Elapsed.TotalMilliseconds,
                    TotalMs: totalSw.Elapsed.TotalMilliseconds,
                    AudioTurnMs: 0,
                    CapturedAt: DateTimeOffset.Now));

            ApiStatus = $"Respuesta recibida a las {DateTime.Now:HH:mm:ss}";
            SetOverlayProcessStatus(string.Empty);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error enviando turno");
            ApiStatus = "Fallo enviando turno";
            SetOverlayProcessStatus(string.Empty);
            AddMessage("Sistema", ex.Message, highlight: true);
        }
        finally
        {
            SetOverlayWaiting(false);
            IsBusy = false;
        }
    }

    private async Task StartListeningAsync()
    {
        if (IsBusy || IsListening)
        {
            return;
        }

        if (string.IsNullOrWhiteSpace(SessionId))
        {
            await InitializeAsync();
            if (string.IsNullOrWhiteSpace(SessionId))
            {
                return;
            }
        }

        IsBusy = true;
        try
        {
            await _audioCaptureService.StartAsync(UseMicrophoneCapture);
            _audioTurnDetector.Reset();

            IsListening = true;
            ListeningStatus = _transcriptionService.IsEnabled
                ? "Escuchando (STT activo)"
                : "Escuchando (STT desactivado)";
            ApiStatus = "Captura en vivo iniciada";
            SetOverlayProcessStatus("Capturando audio del PC...");
            _overlayWindowService.Show();
            OverlayStatus = "Overlay visible";
            AddMessage(
                "Sistema",
                UseMicrophoneCapture
                    ? "Escucha iniciada: audio del sistema + microfono."
                    : "Escucha iniciada: audio del sistema.",
                highlight: false);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "No se pudo iniciar la captura en vivo");
            ApiStatus = "Fallo al iniciar captura";
            ListeningStatus = "Error";
            AddMessage("Sistema", ex.Message, highlight: true);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task StopListeningAsync()
    {
        if (IsBusy || !IsListening)
        {
            return;
        }

        IsBusy = true;
        try
        {
            await _audioCaptureService.StopAsync();
            _audioTurnDetector.Reset();

            IsListening = false;
            ListeningStatus = "Detenido";
            ApiStatus = "Captura en vivo detenida";
            SetOverlayProcessStatus(string.Empty);
            AddMessage("Sistema", "Captura detenida.", highlight: false);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error deteniendo captura");
            ApiStatus = "Fallo al detener captura";
            AddMessage("Sistema", ex.Message, highlight: true);
        }
        finally
        {
            IsBusy = false;
        }
    }

    private void OnAudioChunkCaptured(object? sender, AudioChunk chunk)
    {
        try
        {
            var turn = _audioTurnDetector.Process(chunk);
            if (turn is null)
            {
                return;
            }

            _ = ProcessDetectedTurnAsync(turn);
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Error procesando chunk de audio");
        }
    }

    private async Task ProcessDetectedTurnAsync(DetectedAudioTurn turn)
    {
        if (string.IsNullOrWhiteSpace(SessionId))
        {
            return;
        }

        await _turnLock.WaitAsync();
        var totalSw = Stopwatch.StartNew();
        try
        {
            var health = await _sessionManager.EnsureSessionHealthAsync(SessionId);
            await RunOnUiAsync(() =>
            {
                WatchdogStatus = $"Watchdog: {(health.Healthy ? "OK" : "Degradado")} ({health.BearerSecondsLeft}s)";
            });

            if (!_transcriptionService.IsEnabled)
            {
                await RunOnUiAsync(() =>
                {
                    ApiStatus = "Turno detectado, pero STT esta desactivado.";
                    SetOverlayProcessStatus(IsListening ? "Capturando audio del PC..." : string.Empty);
                });
                return;
            }

            var sttSw = Stopwatch.StartNew();
            await RunOnUiAsync(() =>
            {
                ApiStatus = "Transcribiendo audio...";
                SetOverlayProcessStatus("Transcribiendo audio...");
            });
            var transcript = await _transcriptionService.TranscribeAsync(turn.WaveBytes);
            sttSw.Stop();
            transcript = _transcriptNormalizer.Normalize(transcript);

            if (string.IsNullOrWhiteSpace(transcript))
            {
                await RunOnUiAsync(() =>
                {
                    ApiStatus = "No se pudo transcribir el ultimo turno.";
                });
                return;
            }

            await RunOnUiAsync(() =>
            {
                AddMessage("Audio", transcript, highlight: false);
                ApiStatus = "Turno transcrito. Enviando a IA...";
                SetOverlayProcessStatus("Enviando a la IA...");
                SetOverlayProcessStatus("Esperando respuesta de la IA...");
            });

            SetOverlayWaiting(true);

            var payload = _promptPolicy.BuildPrompt(SelectedMode, transcript);
            var streamingBuilder = new StringBuilder();
            var waitingCleared = 0;

            void OnPartial(string chunk)
            {
                if (string.IsNullOrWhiteSpace(chunk))
                {
                    return;
                }

                if (Interlocked.CompareExchange(ref waitingCleared, 1, 0) == 0)
                {
                    SetOverlayWaiting(false);
                    SetOverlayProcessStatus("Recibiendo respuesta de la IA...");
                }

                lock (streamingBuilder)
                {
                    streamingBuilder.Append(chunk);
                    var partial = streamingBuilder.ToString();
                    _ = RunOnUiAsync(() =>
                    {
                        UpsertMessage("IA", partial, highlight: true);
                        ApiStatus = "Recibiendo respuesta en streaming...";
                    });
                }
            }

            var apiSw = Stopwatch.StartNew();
            var result = await _conversationManager.SendTurnAsync(SessionId, payload, OnPartial);
            apiSw.Stop();

            await SynchronizeRecoveredSessionAsync(result.EffectiveSessionId);

            var assistantText = result.AssistantText;
            if (string.IsNullOrWhiteSpace(assistantText))
            {
                assistantText = "No se pudo extraer texto de respuesta del endpoint /message.";
            }

            var renderSw = Stopwatch.StartNew();
            await RunOnUiAsync(() =>
            {
                UpsertMessage("IA", assistantText, highlight: true);
                PlayAssistantReplySound();
                ApiStatus = $"Respuesta recibida a las {DateTime.Now:HH:mm:ss}";
                SetOverlayProcessStatus(IsListening ? "Capturando audio del PC..." : string.Empty);
            });
            renderSw.Stop();

            totalSw.Stop();
            await RunOnUiAsync(() =>
            {
                RegisterLatencySample(
                    new LatencySample(
                        Source: "audio",
                        SttMs: sttSw.Elapsed.TotalMilliseconds,
                        ApiMs: apiSw.Elapsed.TotalMilliseconds,
                        RenderMs: renderSw.Elapsed.TotalMilliseconds,
                        TotalMs: totalSw.Elapsed.TotalMilliseconds,
                        AudioTurnMs: turn.DurationMs,
                        CapturedAt: DateTimeOffset.Now));
            });
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error procesando turno detectado");
            await RunOnUiAsync(() =>
            {
                ApiStatus = "Error en pipeline de audio";
                SetOverlayProcessStatus(IsListening ? "Capturando audio del PC..." : string.Empty);
                AddMessage("Sistema", ex.Message, highlight: true);
            });
        }
        finally
        {
            SetOverlayWaiting(false);
            _turnLock.Release();
        }
    }

    private static Task RunOnUiAsync(Action action)
    {
        var dispatcher = Application.Current?.Dispatcher;
        if (dispatcher is null || dispatcher.CheckAccess())
        {
            action();
            return Task.CompletedTask;
        }

        return dispatcher.InvokeAsync(action).Task;
    }

    private void AddMessage(string role, string text, bool highlight)
    {
        _overlayStore.AddMessage(role, text, highlight);

        if (highlight && !_overlayWindowService.IsVisible)
        {
            _overlayWindowService.Show();
            OverlayStatus = "Overlay visible";
        }
    }

    private void UpsertMessage(string role, string text, bool highlight)
    {
        _overlayStore.UpsertLatestMessage(role, text, highlight);

        if (highlight && !_overlayWindowService.IsVisible)
        {
            _overlayWindowService.Show();
            OverlayStatus = "Overlay visible";
        }
    }

    private void SetOverlayWaiting(bool isWaiting)
    {
        _overlayStore.SetWaitingForResponse(isWaiting);
    }

    private void SetOverlayProcessStatus(string text)
    {
        _overlayStore.SetProcessStatus(text);
    }

    private static void PlayAssistantReplySound()
    {
        try
        {
            var player = AssistantReplySoundPlayer.Value;
            if (player is not null)
            {
                player.Play();
                return;
            }
        }
        catch
        {
            // Ignoramos para intentar fallback.
        }

        try
        {
            SystemSounds.Exclamation.Play();
        }
        catch
        {
            // Si no hay audio disponible en el sistema, seguimos sin bloquear flujo.
        }
    }

    private static SoundPlayer? CreateAssistantReplySoundPlayer()
    {
        var windowsDir = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        if (string.IsNullOrWhiteSpace(windowsDir))
        {
            return null;
        }

        var candidates = new[]
        {
            Path.Combine(windowsDir, "Media", "Windows Notify Messaging.wav"),
            Path.Combine(windowsDir, "Media", "Windows Notify Calendar.wav"),
            Path.Combine(windowsDir, "Media", "Windows Notify.wav"),
        };

        foreach (var path in candidates)
        {
            if (!File.Exists(path))
            {
                continue;
            }

            try
            {
                var player = new SoundPlayer(path);
                player.Load();
                return player;
            }
            catch
            {
                // Si un archivo no se puede cargar, intentamos con el siguiente.
            }
        }

        return null;
    }

    private void SyncMessages()
    {
        Messages.Clear();
        foreach (var item in _overlayStore.Messages)
        {
            Messages.Add(item);
        }
    }

    private void ToggleOverlay()
    {
        _overlayWindowService.Toggle();
        OverlayStatus = _overlayWindowService.IsVisible ? "Overlay visible" : "Overlay oculto";
    }

    private void ClearHistory()
    {
        _overlayStore.Clear();
        ApiStatus = "Historial limpiado";
    }

    private void OnOverlayStateChanged(object? sender, EventArgs e)
    {
        _ = RunOnUiAsync(SyncMessages);
    }

    private void RegisterLatencySample(LatencySample sample)
    {
        _latencyTracker.Add(sample);
        LatencySampleCount = _latencyTracker.Samples.Count;
        LatencySummary = _latencyTracker.BuildSummary();

        RecentLatencies.Clear();
        foreach (var item in _latencyTracker.Samples
                     .OrderByDescending(x => x.CapturedAt)
                     .Take(12))
        {
            RecentLatencies.Add(item);
        }
    }

    private void StartWatchdogLoop()
    {
        StopWatchdogLoop();

        if (string.IsNullOrWhiteSpace(SessionId))
        {
            return;
        }

        _watchdogCts = new CancellationTokenSource();
        _ = Task.Run(() => WatchdogLoopAsync(SessionId, _watchdogCts.Token));
    }

    private void StopWatchdogLoop()
    {
        if (_watchdogCts is null)
        {
            return;
        }

        try
        {
            _watchdogCts.Cancel();
        }
        finally
        {
            _watchdogCts.Dispose();
            _watchdogCts = null;
            WatchdogStatus = "Watchdog inactivo";
        }
    }

    private async Task WatchdogLoopAsync(string sessionId, CancellationToken cancellationToken)
    {
        try
        {
            var interval = Math.Max(15, _sessionHealthOptions.CheckIntervalSeconds);
            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(interval));

            while (await timer.WaitForNextTickAsync(cancellationToken))
            {
                var health = await _sessionManager.EnsureSessionHealthAsync(sessionId, cancellationToken);

                await RunOnUiAsync(() =>
                {
                    WatchdogStatus = $"Watchdog: {(health.Healthy ? "OK" : "Degradado")} ({health.BearerSecondsLeft}s)";
                    if (health.RecoveryExecuted)
                    {
                        AddMessage("Sistema", $"Watchdog recover: {health.Note}", highlight: false);
                    }
                });
            }
        }
        catch (OperationCanceledException)
        {
            // cierre normal
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Watchdog loop fallo");
            await RunOnUiAsync(() => WatchdogStatus = "Watchdog: error temporal");
        }
    }

    private async Task ExportMetricsJsonAsync()
    {
        var samples = _latencyTracker.Samples;
        if (samples.Count == 0)
        {
            ApiStatus = "No hay metricas para exportar.";
            return;
        }

        var path = await _diagnosticsExportService.ExportJsonAsync(samples);
        LastExportPath = path;
        ApiStatus = "Metricas exportadas a JSON.";
        AddMessage("Sistema", $"Export JSON: {path}", highlight: false);
    }

    private async Task ExportMetricsCsvAsync()
    {
        var samples = _latencyTracker.Samples;
        if (samples.Count == 0)
        {
            ApiStatus = "No hay metricas para exportar.";
            return;
        }

        var path = await _diagnosticsExportService.ExportCsvAsync(samples);
        LastExportPath = path;
        ApiStatus = "Metricas exportadas a CSV.";
        AddMessage("Sistema", $"Export CSV: {path}", highlight: false);
    }

    private async Task SynchronizeRecoveredSessionAsync(string? effectiveSessionId)
    {
        if (string.IsNullOrWhiteSpace(effectiveSessionId)
            || string.Equals(effectiveSessionId, SessionId, StringComparison.Ordinal))
        {
            return;
        }

        var newSessionId = effectiveSessionId;
        await RunOnUiAsync(() => SessionId = newSessionId);

        try
        {
            var context = await _conversationManager.EnsureConversationAsync(newSessionId);
            await RunOnUiAsync(() => ConversationId = context.ConversationId);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Sesion recuperada pero no se pudo resolver conversacion activa.");
            await RunOnUiAsync(() => ConversationId = string.Empty);
        }

        await RunOnUiAsync(() =>
        {
            ApiStatus = "Sesion recuperada automaticamente tras Session not found.";
            AddMessage("Sistema", $"Sesion recuperada automaticamente: {newSessionId}", highlight: false);
        });
    }

    private static bool LooksLikeMissingBootstrapFlow(string message)
    {
        return message.Contains("no valid flow found", StringComparison.OrdinalIgnoreCase)
            || message.Contains("capture app traffic", StringComparison.OrdinalIgnoreCase)
            || message.Contains("ndjson", StringComparison.OrdinalIgnoreCase);
    }
}
