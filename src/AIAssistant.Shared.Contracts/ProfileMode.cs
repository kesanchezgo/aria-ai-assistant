namespace AIAssistant.Shared.Contracts.Profiles;

public enum ProfileMode
{
    InterviewAssistedEs = 0,
    EnglishPractice = 1
}

public static class ProfileModeExtensions
{
    public static string ToLabel(this ProfileMode mode)
    {
        return mode switch
        {
            ProfileMode.InterviewAssistedEs => "Entrevista Asistida (ES)",
            ProfileMode.EnglishPractice => "English Practice",
            _ => mode.ToString(),
        };
    }
}