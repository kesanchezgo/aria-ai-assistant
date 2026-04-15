namespace AIAssistant.Core.Transcription;

public interface ITranscriptNormalizer
{
    string Normalize(string rawTranscript);
}