using System.Collections.Specialized;
using System.ComponentModel;
using System.Windows;
using System.Windows.Input;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using AIAssistant.ClientApp.ViewModels;
using System.Windows.Threading;

namespace AIAssistant.ClientApp;

public partial class OverlayWindow : Window
{
    private readonly OverlayViewModel _viewModel;

    public OverlayWindow(OverlayViewModel viewModel)
    {
        _viewModel = viewModel;
        InitializeComponent();
        DataContext = _viewModel;
        Loaded += OnLoaded;
        Closed += OnClosed;
    }

    private void OnLoaded(object sender, RoutedEventArgs e)
    {
        Loaded -= OnLoaded;

        _viewModel.Messages.CollectionChanged += OnMessagesCollectionChanged;
        _viewModel.PropertyChanged += OnViewModelPropertyChanged;

        ApplyDockedPlacement(keepCurrentWidth: true);
        ScrollToLatestMessage();
    }

    private void OnClosed(object? sender, EventArgs e)
    {
        _viewModel.Messages.CollectionChanged -= OnMessagesCollectionChanged;
        _viewModel.PropertyChanged -= OnViewModelPropertyChanged;
    }

    private void OnViewModelPropertyChanged(object? sender, PropertyChangedEventArgs e)
    {
        if (!string.Equals(e.PropertyName, nameof(OverlayViewModel.OverlayDockSide), StringComparison.Ordinal))
        {
            return;
        }

        ApplyDockedPlacement(keepCurrentWidth: true);
    }

    private void Root_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        if (e.ButtonState != MouseButtonState.Pressed)
        {
            return;
        }

        var source = e.OriginalSource as DependencyObject;
        if (IsInteractiveSource(source))
        {
            return;
        }

        TryDragMove();
    }

    private void InnerResizeThumb_DragDelta(object sender, DragDeltaEventArgs e)
    {
        var workArea = SystemParameters.WorkArea;
        var maxWidth = Math.Max(MinWidth, workArea.Width * 0.78);
        var widthDelta = _viewModel.IsDockedRight ? -e.HorizontalChange : e.HorizontalChange;
        var newWidth = Math.Clamp(Width + widthDelta, MinWidth, maxWidth);

        Width = newWidth;
        Height = workArea.Height;
        Top = workArea.Top;
        Left = _viewModel.IsDockedRight
            ? workArea.Right - Width
            : workArea.Left;
    }

    private void OnMessagesCollectionChanged(object? sender, NotifyCollectionChangedEventArgs e)
    {
        ScrollToLatestMessage();
    }

    private void ScrollToLatestMessage()
    {
        if (MessagesListBox.Items.Count == 0)
        {
            return;
        }

        _ = Dispatcher.BeginInvoke(() =>
        {
            if (MessagesListBox.Items.Count == 0)
            {
                return;
            }

            var latest = MessagesListBox.Items[MessagesListBox.Items.Count - 1];
            MessagesListBox.ScrollIntoView(latest);
        }, DispatcherPriority.Background);
    }

    private void ApplyDockedPlacement(bool keepCurrentWidth)
    {
        var workArea = SystemParameters.WorkArea;
        var defaultWidth = keepCurrentWidth ? Width : 430;
        var maxWidth = Math.Max(MinWidth, workArea.Width * 0.78);

        Width = Math.Clamp(defaultWidth, MinWidth, maxWidth);
        Height = workArea.Height;
        Top = workArea.Top;
        Left = _viewModel.IsDockedRight
            ? workArea.Right - Width
            : workArea.Left;
    }

    private void TryDragMove()
    {
        try
        {
            DragMove();
        }
        catch
        {
            // Ignora casos esporadicos donde DragMove falla por estado del mouse.
        }
    }

    private static bool IsInteractiveSource(DependencyObject? source)
    {
        while (source is not null)
        {
            if (source is Button
                || source is TextBox
                || source is ListBox
                || source is ListBoxItem
                || source is ScrollBar
                || source is Thumb)
            {
                return true;
            }

            source = VisualTreeHelper.GetParent(source);
        }

        return false;
    }
}