namespace AIAssistant.UI.Overlay;

public sealed class OverlayStateStore
{
    private readonly object _syncRoot = new();
    private readonly LinkedList<OverlayEntry> _messages = new();
    private OverlayPreferences _preferences = OverlayPreferences.Default;
    private string _processStatusText = string.Empty;
    private bool _isWaitingForResponse;

    public int MaxMessages
    {
        get
        {
            lock (_syncRoot)
            {
                return _preferences.MaxMessages;
            }
        }
    }

    public OverlayPreferences Preferences
    {
        get
        {
            lock (_syncRoot)
            {
                return _preferences;
            }
        }
    }

    public bool IsWaitingForResponse
    {
        get
        {
            lock (_syncRoot)
            {
                return _isWaitingForResponse;
            }
        }
    }

    public string ProcessStatusText
    {
        get
        {
            lock (_syncRoot)
            {
                return _processStatusText;
            }
        }
    }

    public event EventHandler? StateChanged;

    public IReadOnlyList<OverlayEntry> Messages
    {
        get
        {
            lock (_syncRoot)
            {
                return _messages.ToList();
            }
        }
    }

    public void AddMessage(string role, string text, bool highlight)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return;
        }

        lock (_syncRoot)
        {
            if (_messages.Count > 0)
            {
                var last = _messages.Last!.Value;
                if (last.Highlight)
                {
                    _messages.Last!.Value = last with { Highlight = false };
                }
            }

            _messages.AddLast(new OverlayEntry(role, text, DateTimeOffset.Now, highlight));

            while (_messages.Count > _preferences.MaxMessages)
            {
                _messages.RemoveFirst();
            }
        }

        StateChanged?.Invoke(this, EventArgs.Empty);
    }

    public void UpsertLatestMessage(string role, string text, bool highlight)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return;
        }

        lock (_syncRoot)
        {
            if (_messages.Count > 0)
            {
                var last = _messages.Last!.Value;
                if (last.Highlight)
                {
                    _messages.Last!.Value = last with { Highlight = false };
                }
            }

            if (_messages.Count > 0)
            {
                var last = _messages.Last!.Value;
                if (string.Equals(last.Role, role, StringComparison.OrdinalIgnoreCase))
                {
                    _messages.Last!.Value = last with
                    {
                        Text = text,
                        Timestamp = DateTimeOffset.Now,
                        Highlight = highlight,
                    };
                }
                else
                {
                    _messages.AddLast(new OverlayEntry(role, text, DateTimeOffset.Now, highlight));
                }
            }
            else
            {
                _messages.AddLast(new OverlayEntry(role, text, DateTimeOffset.Now, highlight));
            }

            while (_messages.Count > _preferences.MaxMessages)
            {
                _messages.RemoveFirst();
            }
        }

        StateChanged?.Invoke(this, EventArgs.Empty);
    }

    public void Clear()
    {
        lock (_syncRoot)
        {
            _messages.Clear();
        }

        StateChanged?.Invoke(this, EventArgs.Empty);
    }

    public void ApplyPreferences(OverlayPreferences preferences)
    {
        var normalized = preferences.Normalize();

        lock (_syncRoot)
        {
            _preferences = normalized;

            while (_messages.Count > _preferences.MaxMessages)
            {
                _messages.RemoveFirst();
            }
        }

        StateChanged?.Invoke(this, EventArgs.Empty);
    }

    public void SetWaitingForResponse(bool value)
    {
        var changed = false;
        lock (_syncRoot)
        {
            if (_isWaitingForResponse != value)
            {
                _isWaitingForResponse = value;
                changed = true;
            }
        }

        if (changed)
        {
            StateChanged?.Invoke(this, EventArgs.Empty);
        }
    }

    public void SetProcessStatus(string? value)
    {
        var normalized = string.IsNullOrWhiteSpace(value) ? string.Empty : value.Trim();
        var changed = false;

        lock (_syncRoot)
        {
            if (!string.Equals(_processStatusText, normalized, StringComparison.Ordinal))
            {
                _processStatusText = normalized;
                changed = true;
            }
        }

        if (changed)
        {
            StateChanged?.Invoke(this, EventArgs.Empty);
        }
    }
}