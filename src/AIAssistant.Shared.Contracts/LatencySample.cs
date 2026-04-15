namespace AIAssistant.Shared.Contracts.Diagnostics;

public sealed record LatencySample(
    string Source,
    double SttMs,
    double ApiMs,
    double RenderMs,
    double TotalMs,
    int AudioTurnMs,
    DateTimeOffset CapturedAt);