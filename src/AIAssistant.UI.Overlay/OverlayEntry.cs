namespace AIAssistant.UI.Overlay;

public sealed record OverlayEntry(
    string Role,
    string Text,
    DateTimeOffset Timestamp,
    bool Highlight);