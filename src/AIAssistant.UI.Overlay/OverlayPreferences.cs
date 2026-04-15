namespace AIAssistant.UI.Overlay;

public sealed record OverlayPreferences(
    double WindowOpacity,
    double MessageFontSize,
    int MaxMessages,
    bool EnableAnimations,
    bool EnableRoleColors,
    bool ShowWaitingIndicator,
    string DockSide)
{
    public const string DockSideRight = "Right";
    public const string DockSideLeft = "Left";

    public static OverlayPreferences Default { get; } = new(
        WindowOpacity: 0.9,
        MessageFontSize: 17,
        MaxMessages: 12,
        EnableAnimations: true,
        EnableRoleColors: true,
        ShowWaitingIndicator: true,
        DockSide: DockSideRight);

    public OverlayPreferences Normalize()
    {
        var opacity = Math.Clamp(WindowOpacity, 0.55, 1.0);
        var fontSize = Math.Clamp(MessageFontSize, 12, 30);
        var maxMessages = Math.Clamp(MaxMessages, 4, 40);
        var dockSide = NormalizeDockSide(DockSide);

        return this with
        {
            WindowOpacity = opacity,
            MessageFontSize = fontSize,
            MaxMessages = maxMessages,
            DockSide = dockSide,
        };
    }

    public static string NormalizeDockSide(string? dockSide)
    {
        return string.Equals(dockSide, DockSideLeft, StringComparison.OrdinalIgnoreCase)
            ? DockSideLeft
            : DockSideRight;
    }
}
