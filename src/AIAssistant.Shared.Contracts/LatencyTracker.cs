namespace AIAssistant.Shared.Contracts.Diagnostics;

public sealed class LatencyTracker
{
    private readonly Queue<LatencySample> _samples = new();

    public int Capacity { get; set; } = 40;

    public IReadOnlyList<LatencySample> Samples => _samples.ToArray();

    public void Add(LatencySample sample)
    {
        _samples.Enqueue(sample);
        while (_samples.Count > Capacity)
        {
            _samples.Dequeue();
        }
    }

    public string BuildSummary()
    {
        if (_samples.Count == 0)
        {
            return "Latencia: sin muestras";
        }

        var totals = _samples.Select(s => s.TotalMs).OrderBy(x => x).ToArray();
        var p95Index = Math.Max(0, (int)Math.Ceiling(totals.Length * 0.95) - 1);
        var p95 = totals[p95Index];
        var average = totals.Average();

        var last = _samples.Last();
        return $"Latencia p95 {p95:0}ms | Prom {average:0}ms | Ult STT {last.SttMs:0}ms | API {last.ApiMs:0}ms | Render {last.RenderMs:0}ms";
    }
}