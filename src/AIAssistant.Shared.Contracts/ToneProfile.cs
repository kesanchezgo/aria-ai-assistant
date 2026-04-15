namespace AIAssistant.Shared.Contracts.Profiles;

public sealed record ToneProfile(
    string Preset,
    string Warm,
    string Enthusiastic,
    string HeadersAndLists,
    string Emoji,
    string Notes);

public static class ProfileCatalog
{
    public static IReadOnlyList<ProfileMode> AllModes { get; } =
        new[]
        {
            ProfileMode.InterviewAssistedEs,
            ProfileMode.EnglishPractice,
        };

    public static ToneProfile GetTone(ProfileMode mode)
    {
        return mode switch
        {
            ProfileMode.InterviewAssistedEs => new ToneProfile(
                Preset: "Efficient",
                Warm: "Less",
                Enthusiastic: "Less",
                HeadersAndLists: "Less",
                Emoji: "Less",
                Notes: "Profesional, directo y facil de responder en voz alta."),
            ProfileMode.EnglishPractice => new ToneProfile(
                Preset: "Friendly",
                Warm: "More",
                Enthusiastic: "Default",
                HeadersAndLists: "Less",
                Emoji: "Less",
                Notes: "Conversacion natural para practicar ingles sin sonar robotico."),
            _ => new ToneProfile("Default", "Default", "Default", "Default", "Default", "Sin configuracion"),
        };
    }
}