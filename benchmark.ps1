$baseUrl = "http://localhost:8010"
$sessionId = $null

try {
    Write-Host "Checking /health..."
    Invoke-RestMethod -Uri "$baseUrl/health" -ErrorAction Stop | Out-Null
    
    Write-Host "Getting sessions..."
    $sessions = Invoke-RestMethod -Uri "$baseUrl/sessions" -ErrorAction Stop
    if ($sessions.Count -eq 0 -or $null -eq $sessions[0].id) {
        throw "No sessions found"
    }
    $sessionId = $sessions[0].id
    Write-Host "Using Session ID: $sessionId"

    Write-Host "Creating new conversation context..."
    Invoke-RestMethod -Uri "$baseUrl/sessions/$sessionId/conversation/new?auto_recover=true" -Method Post -ErrorAction Stop | Out-Null

    $results = @()

    for ($i = 1; $i -le 5; $i++) {
        $start = Get-Date
        $firstDataMs = $null
        $doneMs = $null
        $streamedText = ""
        $finalReply = ""
        
        $body = @{
            text = "Entrevista tecnica. Responde en maximo 2 frases concretas. Input: como estas? iteracion $i"
            auto_recover = $false
        } | ConvertTo-Json

        $request = [System.Net.HttpWebRequest]::Create("$baseUrl/sessions/$sessionId/message/stream")
        $request.Method = "POST"
        $request.ContentType = "application/json"
        $request.Timeout = 30000
        
        $writer = New-Object System.IO.StreamWriter($request.GetRequestStream())
        $writer.Write($body)
        $writer.Close()

        $response = $request.GetResponse()
        $reader = New-Object System.IO.StreamReader($response.GetResponseStream())

        while (!$reader.EndOfStream) {
            $line = $reader.ReadLine()
            if ([string]::IsNullOrWhiteSpace($line)) { continue }
            
            if ($line -match "^data: (.*)") {
                $dataContent = $matches[1].Trim()
                
                if ($dataContent -eq "[DONE]") {
                    $doneMs = (Get-Date).Subtract($start).TotalMilliseconds
                    break
                }

                if ($null -eq $firstDataMs) {
                    $firstDataMs = (Get-Date).Subtract($start).TotalMilliseconds
                }

                try {
                    $json = $dataContent | ConvertFrom-Json
                    if ($json.delta) { $streamedText += $json.delta }
                    if ($json.reply) { $finalReply = $json.reply }
                } catch {}
            }
        }
        $reader.Close()
        $response.Close()

        $mergedText = ""
        if (![string]::IsNullOrEmpty($finalReply) -and $finalReply.StartsWith($streamedText)) { $mergedText = $finalReply }
        elseif (![string]::IsNullOrEmpty($streamedText)) { $mergedText = $streamedText }
        elseif (![string]::IsNullOrEmpty($finalReply)) { $mergedText = $finalReply }

        $qualityOk = ![string]::IsNullOrEmpty($mergedText)
        if ($mergedText -match "¿Y tú\?.*?¿Y tú\?") { $qualityOk = $false }
        if ($mergedText -match "[a-zA-Z0-9]\?[a-zA-Z0-9]") { $qualityOk = $false } # Concatenación sin espacio

        Write-Host "#$i first_data_ms=$([math]::Round($firstDataMs,2)) done_ms=$([math]::Round($doneMs,2)) quality_ok=$qualityOk merged='$mergedText'"
        
        $results += [PSCustomObject]@{
            FirstData = $firstDataMs
            Done = $doneMs
            Quality = $qualityOk
        }
    }

    $firstDataValues = $results.FirstData
    $doneValues = $results.Done
    $okCount = ($results | Where-Object { $_.Quality -eq $true }).Count

    Write-Host "`nSummary:"
    Write-Host "avg_first_data_ms = $([math]::Round(($firstDataValues | Measure-Object -Average).Average, 2))"
    Write-Host "min_first_data_ms = $([math]::Round(($firstDataValues | Measure-Object -Minimum).Minimum, 2))"
    Write-Host "max_first_data_ms = $([math]::Round(($firstDataValues | Measure-Object -Maximum).Maximum, 2))"
    Write-Host "avg_done_ms = $([math]::Round(($doneValues | Measure-Object -Average).Average, 2))"
    Write-Host "min_done_ms = $([math]::Round(($doneValues | Measure-Object -Minimum).Minimum, 2))"
    Write-Host "max_done_ms = $([math]::Round(($doneValues | Measure-Object -Maximum).Maximum, 2))"
    Write-Host "quality_ok_count/5 = $okCount/5"

} catch {
    Write-Error "Error: $_"
    exit 1
}
