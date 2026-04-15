using System.Windows;
using System.Windows.Media;
using Microsoft.Win32;

namespace AIAssistant.ClientApp.Theming;

public sealed class ThemeService : IThemeService
{
    private static readonly IReadOnlyDictionary<string, string> LightPalette = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["Brush.AppBackground"] = "#FFF3F4F6",
        ["Brush.Surface"] = "#FFF9FAFB",
        ["Brush.SurfaceMuted"] = "#FFFFFFFF",
        ["Brush.SurfaceAlt"] = "#FFF1F5F9",
        ["Brush.Border"] = "#FFD1D5DB",
        ["Brush.TextPrimary"] = "#FF111827",
        ["Brush.TextSecondary"] = "#FF374151",
        ["Brush.TextMuted"] = "#FF6B7280",
        ["Brush.DisabledForeground"] = "#FF9CA3AF",
        ["Brush.DisabledBackground"] = "#FFE5E7EB",
        ["Brush.Accent"] = "#FF2563EB",
        ["Brush.StatusInfo"] = "#FF2563EB",
        ["Brush.StatusSuccess"] = "#FF059669",
        ["Brush.StatusWarning"] = "#FFD97706",
        ["Brush.StatusError"] = "#FFDC2626",
        ["Brush.HighlightSurface"] = "#FFDBEAFE",
        ["Brush.InputBackground"] = "#FFFFFFFF",
        ["Brush.InputForeground"] = "#FF111827",
        ["Brush.ButtonBackground"] = "#FFE5E7EB",
        ["Brush.ButtonForeground"] = "#FF111827",
        ["Brush.ButtonBorder"] = "#FF9CA3AF",
        ["Brush.OverlayBackground"] = "#FFF3F4F6",
        ["Brush.OverlayHeaderBackground"] = "#FFE5E7EB",
        ["Brush.OverlayBorder"] = "#FFD1D5DB",
        ["Brush.OverlayTextPrimary"] = "#FF111827",
        ["Brush.OverlayTextSecondary"] = "#FF4B5563",
        ["Brush.OverlayItemBackground"] = "#FFFFFFFF",
        ["Brush.OverlayHighlightBackground"] = "#FFDBEAFE",
        ["Brush.OverlayHighlightBorder"] = "#FF60A5FA",
        ["Brush.OverlayRoleSystemBackground"] = "#FFF3F4F6",
        ["Brush.OverlayRoleSystemBorder"] = "#FF94A3B8",
        ["Brush.OverlayRoleUserBackground"] = "#FFEFF6FF",
        ["Brush.OverlayRoleUserBorder"] = "#FF60A5FA",
        ["Brush.OverlayRoleAssistantBackground"] = "#FFECFDF5",
        ["Brush.OverlayRoleAssistantBorder"] = "#FF34D399",
        ["Brush.OverlayRoleAudioBackground"] = "#FFFFF7ED",
        ["Brush.OverlayRoleAudioBorder"] = "#FFF59E0B",
        ["Brush.TabStripBackground"] = "#FFF1F5F9",
        ["Brush.TabItemBackground"] = "#FFE2E8F0",
        ["Brush.TabItemActiveBackground"] = "#FFF9FAFB",
        ["Brush.TabItemHoverBackground"] = "#FFE7EEF8",
        ["Brush.TabItemActiveBorder"] = "#FF60A5FA",
    };

    private static readonly IReadOnlyDictionary<string, string> DarkPalette = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["Brush.AppBackground"] = "#FF0F172A",
        ["Brush.Surface"] = "#FF172033",
        ["Brush.SurfaceMuted"] = "#FF1B263B",
        ["Brush.SurfaceAlt"] = "#FF22314A",
        ["Brush.Border"] = "#FF415A77",
        ["Brush.TextPrimary"] = "#FFE2E8F0",
        ["Brush.TextSecondary"] = "#FFCBD5E1",
        ["Brush.TextMuted"] = "#FF94A3B8",
        ["Brush.DisabledForeground"] = "#FF718096",
        ["Brush.DisabledBackground"] = "#FF1A2233",
        ["Brush.Accent"] = "#FF60A5FA",
        ["Brush.StatusInfo"] = "#FF93C5FD",
        ["Brush.StatusSuccess"] = "#FF34D399",
        ["Brush.StatusWarning"] = "#FFFBBF24",
        ["Brush.StatusError"] = "#FFFCA5A5",
        ["Brush.HighlightSurface"] = "#FF253A5A",
        ["Brush.InputBackground"] = "#FF1A2438",
        ["Brush.InputForeground"] = "#FFE2E8F0",
        ["Brush.ButtonBackground"] = "#FF23314A",
        ["Brush.ButtonForeground"] = "#FFE2E8F0",
        ["Brush.ButtonBorder"] = "#FF415A77",
        ["Brush.OverlayBackground"] = "#FF0D1830",
        ["Brush.OverlayHeaderBackground"] = "#FF1A3357",
        ["Brush.OverlayBorder"] = "#FF2D5A88",
        ["Brush.OverlayTextPrimary"] = "#FFEAF3FF",
        ["Brush.OverlayTextSecondary"] = "#FF9DB8D6",
        ["Brush.OverlayItemBackground"] = "#FF142947",
        ["Brush.OverlayHighlightBackground"] = "#FF1B3D63",
        ["Brush.OverlayHighlightBorder"] = "#FF74D7FF",
        ["Brush.OverlayRoleSystemBackground"] = "#FF213654",
        ["Brush.OverlayRoleSystemBorder"] = "#FF6E8DB1",
        ["Brush.OverlayRoleUserBackground"] = "#FF12335C",
        ["Brush.OverlayRoleUserBorder"] = "#FF6BC4FF",
        ["Brush.OverlayRoleAssistantBackground"] = "#FF173D52",
        ["Brush.OverlayRoleAssistantBorder"] = "#FF40E2B5",
        ["Brush.OverlayRoleAudioBackground"] = "#FF3E3119",
        ["Brush.OverlayRoleAudioBorder"] = "#FFFAB45F",
        ["Brush.TabStripBackground"] = "#FF1B263B",
        ["Brush.TabItemBackground"] = "#FF24344D",
        ["Brush.TabItemActiveBackground"] = "#FF172033",
        ["Brush.TabItemHoverBackground"] = "#FF2B3F5D",
        ["Brush.TabItemActiveBorder"] = "#FF60A5FA",
    };

    public string CurrentSelection { get; private set; } = "System";

    public string CurrentEffective { get; private set; } = "Light";

    public void Apply(string? mode)
    {
        var selected = Normalize(mode);
        var effective = ResolveEffective(selected);

        CurrentSelection = selected;
        CurrentEffective = effective;

        var palette = string.Equals(effective, "Dark", StringComparison.Ordinal)
            ? DarkPalette
            : LightPalette;

        ApplyPalette(palette);
    }

    private static string Normalize(string? mode)
    {
        if (string.Equals(mode, "Dark", StringComparison.OrdinalIgnoreCase))
        {
            return "Dark";
        }

        if (string.Equals(mode, "Light", StringComparison.OrdinalIgnoreCase))
        {
            return "Light";
        }

        return "System";
    }

    private static string ResolveEffective(string selected)
    {
        if (string.Equals(selected, "System", StringComparison.Ordinal))
        {
            return IsSystemDarkMode() ? "Dark" : "Light";
        }

        return selected;
    }

    private static bool IsSystemDarkMode()
    {
        try
        {
            var value = Registry.GetValue(
                @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                "AppsUseLightTheme",
                1);

            if (value is int intValue)
            {
                return intValue == 0;
            }

            if (value is byte byteValue)
            {
                return byteValue == 0;
            }
        }
        catch
        {
            // Fallback a light si no se puede leer el registro.
        }

        return false;
    }

    private static void ApplyPalette(IReadOnlyDictionary<string, string> palette)
    {
        var resources = Application.Current?.Resources;
        if (resources is null)
        {
            return;
        }

        foreach (var item in palette)
        {
            resources[item.Key] = BuildBrush(item.Value);
        }

        ApplySystemBrushAliases(resources, palette);
    }

    private static void ApplySystemBrushAliases(ResourceDictionary resources, IReadOnlyDictionary<string, string> palette)
    {
        resources[SystemColors.ControlBrushKey] = BuildBrush(palette["Brush.Surface"]);
        resources[SystemColors.ControlTextBrushKey] = BuildBrush(palette["Brush.TextPrimary"]);
        resources[SystemColors.WindowBrushKey] = BuildBrush(palette["Brush.SurfaceMuted"]);
        resources[SystemColors.WindowTextBrushKey] = BuildBrush(palette["Brush.TextPrimary"]);
        resources[SystemColors.ControlDarkBrushKey] = BuildBrush(palette["Brush.Border"]);
        resources[SystemColors.ControlDarkDarkBrushKey] = BuildBrush(palette["Brush.Border"]);
        resources[SystemColors.ControlLightBrushKey] = BuildBrush(palette["Brush.SurfaceAlt"]);
        resources[SystemColors.ControlLightLightBrushKey] = BuildBrush(palette["Brush.Surface"]);
        resources[SystemColors.InactiveSelectionHighlightBrushKey] = BuildBrush(palette["Brush.HighlightSurface"]);
        resources[SystemColors.InactiveSelectionHighlightTextBrushKey] = BuildBrush(palette["Brush.TextPrimary"]);
        resources[SystemColors.HighlightBrushKey] = BuildBrush(palette["Brush.HighlightSurface"]);
        resources[SystemColors.HighlightTextBrushKey] = BuildBrush(palette["Brush.TextPrimary"]);
        resources[SystemColors.MenuBrushKey] = BuildBrush(palette["Brush.Surface"]);
        resources[SystemColors.MenuTextBrushKey] = BuildBrush(palette["Brush.TextPrimary"]);
        resources[SystemColors.InfoBrushKey] = BuildBrush(palette["Brush.SurfaceAlt"]);
        resources[SystemColors.InfoTextBrushKey] = BuildBrush(palette["Brush.TextPrimary"]);
        resources[SystemColors.GrayTextBrushKey] = BuildBrush(palette["Brush.DisabledForeground"]);
    }

    private static SolidColorBrush BuildBrush(string hex)
    {
        var color = (Color)ColorConverter.ConvertFromString(hex);
        var brush = new SolidColorBrush(color);
        brush.Freeze();
        return brush;
    }
}
