using AIAssistant.ClientApp.ViewModels;
using AIAssistant.ClientApp.Services;
using AIAssistant.ClientApp.Diagnostics;
using AIAssistant.ClientApp.Configuration;
using AIAssistant.ClientApp.Theming;
using AIAssistant.Core.Audio;
using AIAssistant.Core.Conversation;
using AIAssistant.Core.Prompting;
using AIAssistant.Core.Session;
using AIAssistant.Core.Transcription;
using AIAssistant.Infrastructure.ApiClient;
using AIAssistant.Shared.Contracts.Api;
using AIAssistant.Shared.Contracts.Diagnostics;
using AIAssistant.UI.Overlay;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Threading;

namespace AIAssistant.ClientApp;

public partial class App : Application
{
	private IHost? _host;
	private int _unhandledDialogShown;

	protected override async void OnStartup(StartupEventArgs e)
	{
		DispatcherUnhandledException += OnDispatcherUnhandledException;
		AppDomain.CurrentDomain.UnhandledException += OnCurrentDomainUnhandledException;
		TaskScheduler.UnobservedTaskException += OnUnobservedTaskException;

		base.OnStartup(e);

		_host = Host
			.CreateDefaultBuilder()
			.ConfigureAppConfiguration(config =>
			{
				config.SetBasePath(AppContext.BaseDirectory);
				config.AddJsonFile("appsettings.json", optional: true, reloadOnChange: true);
			})
			.ConfigureServices((context, services) =>
			{
				var audioOptions = context.Configuration
					.GetSection(TurnDetectionOptions.SectionName)
					.Get<TurnDetectionOptions>() ?? new TurnDetectionOptions();

				var sessionHealthOptions = context.Configuration
					.GetSection(SessionHealthOptions.SectionName)
					.Get<SessionHealthOptions>() ?? new SessionHealthOptions();

				var transcriptionOptions = context.Configuration
					.GetSection(TranscriptionOptions.SectionName)
					.Get<TranscriptionOptions>() ?? new TranscriptionOptions();

				var diagnosticsExportOptions = context.Configuration
					.GetSection(DiagnosticsExportOptions.SectionName)
					.Get<DiagnosticsExportOptions>() ?? new DiagnosticsExportOptions();

				services.Configure<ApiClientOptions>(
					context.Configuration.GetSection(ApiClientOptions.SectionName));

				services.AddSingleton(audioOptions);
				services.AddSingleton(sessionHealthOptions);
				services.AddSingleton(transcriptionOptions);
				services.AddSingleton(diagnosticsExportOptions);
				services.AddSingleton<IAppSettingsEditor, AppSettingsEditor>();
				services.AddSingleton<IThemeService, ThemeService>();
				services.AddSingleton<LatencyTracker>();
				services.AddSingleton<IDiagnosticsExportService, DiagnosticsExportService>();

				services.AddHttpClient<IAiRequestApiClient, AiRequestApiClient>((sp, client) =>
				{
					var options = sp.GetRequiredService<IOptions<ApiClientOptions>>().Value;
					client.BaseAddress = new Uri(options.BaseUrl, UriKind.Absolute);
					client.Timeout = TimeSpan.FromSeconds(Math.Max(5, options.TimeoutSeconds));
				});

				services.AddHttpClient<OpenAiCompatibleTranscriptionService>((sp, client) =>
				{
					var options = sp.GetRequiredService<TranscriptionOptions>();
					client.BaseAddress = new Uri(options.BaseUrl, UriKind.Absolute);
					client.Timeout = TimeSpan.FromSeconds(Math.Max(5, options.TimeoutSeconds));
				});

				services.AddSingleton<WhisperCliTranscriptionService>();
				services.AddSingleton<IAudioTranscriptionService, SwitchableTranscriptionService>();

				services.AddSingleton<IAudioCaptureService, NAudioCaptureService>();
				services.AddSingleton<AudioTurnDetector>();
				services.AddSingleton<TurnDecisionEngine>();
				services.AddSingleton<ITranscriptNormalizer, BasicTranscriptNormalizer>();
				services.AddSingleton<OverlayStateStore>();
				services.AddSingleton<OverlayViewModel>();
				services.AddSingleton<IOverlayWindowService, OverlayWindowService>();

				services.AddSingleton<ISessionManager, SessionManager>();
				services.AddSingleton<IConversationManager, ConversationManager>();
				services.AddSingleton<PromptPolicyService>();

				services.AddSingleton<MainViewModel>();
				services.AddSingleton<MainWindow>();
			})
			.Build();

		await _host.StartAsync();

		var settingsEditor = _host.Services.GetRequiredService<IAppSettingsEditor>();
		var themeService = _host.Services.GetRequiredService<IThemeService>();
		var overlayStore = _host.Services.GetRequiredService<OverlayStateStore>();
		var snapshot = settingsEditor.Load();
		themeService.Apply(snapshot.AppearanceTheme);

		overlayStore.ApplyPreferences(
			new OverlayPreferences(
				WindowOpacity: snapshot.OverlayOpacity,
				MessageFontSize: snapshot.OverlayMessageFontSize,
				MaxMessages: snapshot.OverlayMaxMessages,
				EnableAnimations: snapshot.OverlayEnableAnimations,
				EnableRoleColors: snapshot.OverlayEnableRoleColors,
				ShowWaitingIndicator: snapshot.OverlayShowWaitingIndicator,
				DockSide: snapshot.OverlayDockSide));

		var mainWindow = _host.Services.GetRequiredService<MainWindow>();
		MainWindow = mainWindow;
		mainWindow.Show();
	}

	protected override async void OnExit(ExitEventArgs e)
	{
		DispatcherUnhandledException -= OnDispatcherUnhandledException;
		AppDomain.CurrentDomain.UnhandledException -= OnCurrentDomainUnhandledException;
		TaskScheduler.UnobservedTaskException -= OnUnobservedTaskException;

		if (_host is not null)
		{
			await _host.StopAsync(TimeSpan.FromSeconds(3));
			_host.Dispose();
		}

		base.OnExit(e);
	}

	private void OnDispatcherUnhandledException(object sender, DispatcherUnhandledExceptionEventArgs e)
	{
		ReportUnhandledException("UI", e.Exception);
		e.Handled = true;
	}

	private void OnCurrentDomainUnhandledException(object? sender, UnhandledExceptionEventArgs e)
	{
		if (e.ExceptionObject is Exception ex)
		{
			ReportUnhandledException("AppDomain", ex);
		}
		else
		{
			Trace.WriteLine($"[FATAL][AppDomain] Excepcion no administrada no tipada: {e.ExceptionObject}");
		}
	}

	private void OnUnobservedTaskException(object? sender, UnobservedTaskExceptionEventArgs e)
	{
		ReportUnhandledException("Task", e.Exception);
		e.SetObserved();
	}

	private void ReportUnhandledException(string origin, Exception exception)
	{
		Trace.WriteLine($"[FATAL][{origin}] {exception}");

		if (Interlocked.Exchange(ref _unhandledDialogShown, 1) != 0)
		{
			return;
		}

		try
		{
			MessageBox.Show(
				$"Se produjo un error inesperado en la aplicacion.\n\nOrigen: {origin}\nMensaje: {exception.Message}",
				"AIAssistant - Error",
				MessageBoxButton.OK,
				MessageBoxImage.Error);
		}
		catch
		{
			// Si no se puede mostrar UI, al menos dejamos rastro en Trace.
		}
	}
}

