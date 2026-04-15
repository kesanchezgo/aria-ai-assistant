using AIAssistant.Shared.Contracts.Profiles;

namespace AIAssistant.Core.Prompting;

public sealed class PromptPolicyService
{
    public string BuildPrompt(ProfileMode mode, string transcript)
    {
        var cleaned = transcript?.Trim() ?? string.Empty;
        if (string.IsNullOrWhiteSpace(cleaned))
        {
            return string.Empty;
        }

        return mode switch
        {
            ProfileMode.EnglishPractice => BuildEnglishPracticePrompt(cleaned),
            _ => BuildInterviewPrompt(cleaned),
        };
    }

    private static string BuildInterviewPrompt(string transcript)
    {
        return string.Join(
            Environment.NewLine,
            "Modo: Entrevista Asistida (espanol).",
            "Objetivo: Responde en 1 a 3 frases cortas, naturales y accionables.",
            "Estilo: Profesional, directo, sin tono de libro.",
            "Si no hay pregunta explicita, sugiere una frase para continuar la conversacion.",
            "Entrada del entrevistador o contexto:",
            transcript);
    }

    private static string BuildEnglishPracticePrompt(string transcript)
    {
        return string.Join(
            Environment.NewLine,
            "Mode: English Practice.",
            "Goal: Reply in simple B1 English in 1 to 3 short sentences.",
            "Style: Friendly and natural, easy to say out loud.",
            "At the end add one short correction line starting with 'Fix:'.",
            "User input:",
            transcript);
    }
}