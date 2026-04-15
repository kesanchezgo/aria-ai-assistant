using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;

namespace AIAssistant.ClientApp.Theming;

internal static class WindowThemeHelper
{
    private const int DwmwaUseImmersiveDarkModeBefore20 = 19;
    private const int DwmwaUseImmersiveDarkMode = 20;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int dwAttribute, ref int pvAttribute, int cbAttribute);

    public static void TryApplyTitleBarTheme(Window window, bool darkMode)
    {
        try
        {
            var handle = new WindowInteropHelper(window).Handle;
            if (handle == IntPtr.Zero)
            {
                return;
            }

            var enabled = darkMode ? 1 : 0;
            var result = DwmSetWindowAttribute(handle, DwmwaUseImmersiveDarkMode, ref enabled, sizeof(int));
            if (result != 0)
            {
                _ = DwmSetWindowAttribute(handle, DwmwaUseImmersiveDarkModeBefore20, ref enabled, sizeof(int));
            }
        }
        catch
        {
            // Ignora si la plataforma no soporta el atributo de title bar oscuro.
        }
    }
}
