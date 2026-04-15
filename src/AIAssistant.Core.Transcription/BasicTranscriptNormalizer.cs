using System.Text.RegularExpressions;

namespace AIAssistant.Core.Transcription;

public sealed class BasicTranscriptNormalizer : ITranscriptNormalizer
{
    private static readonly Regex MultiSpaceRegex = new(@"\s+", RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private static readonly Regex UrlLikeRegex = new(
        @"(?:https?://|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:/\S*)?\b",
        RegexOptions.Compiled | RegexOptions.CultureInvariant | RegexOptions.IgnoreCase);

    private static readonly Regex CaptionBoilerplateRegex = new(
        @"\b(?:suscr[ií]bete|subscribe(?:\s+now)?|amara\.org|subtitles?|subtitulos?|subt[ií]tulos?|caption(?:s)?|closed\s+captions?|turn\s+on\s+notifications?)\b",
        RegexOptions.Compiled | RegexOptions.CultureInvariant | RegexOptions.IgnoreCase);

    private static readonly Regex BracketedNoiseRegex = new(
        @"\[(?:\s*(?:music|musica|música|applause|laughter|noise|silence|inaudible|sfx|ruido|sonido)\s*)\]",
        RegexOptions.Compiled | RegexOptions.CultureInvariant | RegexOptions.IgnoreCase);

    private static readonly Regex AngleNoiseRegex = new(
        @"<(?:\s*(?:music|applause|laughter|noise|silence|inaudible|sfx|ruido|sonido)\s*)>",
        RegexOptions.Compiled | RegexOptions.CultureInvariant | RegexOptions.IgnoreCase);

    private static readonly Regex SymbolOnlyRegex = new(@"^[\p{P}\p{S}\s]+$", RegexOptions.Compiled | RegexOptions.CultureInvariant);

    public string Normalize(string rawTranscript)
    {
        if (string.IsNullOrWhiteSpace(rawTranscript))
        {
            return string.Empty;
        }

        var normalized = rawTranscript.Trim();
        normalized = BracketedNoiseRegex.Replace(normalized, " ");
        normalized = AngleNoiseRegex.Replace(normalized, " ");
        normalized = UrlLikeRegex.Replace(normalized, " ");
        normalized = CaptionBoilerplateRegex.Replace(normalized, " ");
        normalized = MultiSpaceRegex.Replace(normalized, " ").Trim();

        if (string.IsNullOrWhiteSpace(normalized))
        {
            return string.Empty;
        }

        if (LooksLikeNoiseOnly(normalized))
        {
            return string.Empty;
        }

        if (SymbolOnlyRegex.IsMatch(normalized))
        {
            return string.Empty;
        }

        return normalized;
    }

    private static bool LooksLikeNoiseOnly(string value)
    {
        var trimmed = value.Trim();
        if (trimmed.Length <= 3)
        {
            return true;
        }

        if (trimmed.Contains("amara.org", StringComparison.OrdinalIgnoreCase)
            || trimmed.Contains("suscrib", StringComparison.OrdinalIgnoreCase)
            || trimmed.Contains("subscribe", StringComparison.OrdinalIgnoreCase)
            || trimmed.Contains("www.", StringComparison.OrdinalIgnoreCase)
            || trimmed.Contains("http://", StringComparison.OrdinalIgnoreCase)
            || trimmed.Contains("https://", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        var wordCount = trimmed.Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Length;
        return wordCount == 1 && trimmed.Length < 8 && UrlLikeRegex.IsMatch(trimmed);
    }
}