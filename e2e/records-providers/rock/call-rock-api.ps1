# Calls GET api/People?$top=1 with the key until Rock answers 200 with JSON.
# The first request also starts Rock, which runs its remaining migrations
# inside it, so early attempts can time out, redirect to an error page, or
# answer with one. Redirects are not followed, so each attempt logs the
# status Rock itself sent. It is also how a later step waits for Rock to come
# back after its application pool is recycled; -NoFact keeps that wait from
# replacing the first call's result in the summary.
param(
    [Parameter(Mandatory)] [string] $SiteUrl,
    [int] $Minutes = 40,
    [string] $KeyEnvName = 'ROCK_PROOF_API_KEY',
    [switch] $NoFact
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'RockProof.psm1')
Add-Type -AssemblyName System.Net.Http

$handler = New-Object System.Net.Http.HttpClientHandler
$handler.AllowAutoRedirect = $false
$client = New-Object System.Net.Http.HttpClient $handler
$client.Timeout = [TimeSpan]::FromMinutes(15)
$client.DefaultRequestHeaders.Add('Authorization-Token', (Get-RequiredEnv $KeyEnvName))
$url = [Uri]::new([Uri] $SiteUrl, 'api/People?$top=1')
$deadline = (Get-Date).AddMinutes($Minutes)

try {
    while ($true) {
        $started = Get-Date
        $status = $null
        $body = ''
        $answer = 'no response'
        # The client timeout bounds one request; this bounds it by the deadline too.
        $remaining = [Math]::Max(1000, ($deadline - $started).TotalMilliseconds)
        $cancel = New-Object System.Threading.CancellationTokenSource ([int] $remaining)
        try {
            $response = $client.GetAsync($url, $cancel.Token).GetAwaiter().GetResult()
            $status = [int] $response.StatusCode
            $answer = "$status"
            if ($response.Headers.Location) {
                $answer += " to $($response.Headers.Location)"
            }
            $body = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        }
        catch {
            $body = $_.Exception.GetBaseException().Message
        }
        finally {
            $cancel.Dispose()
        }

        if ($status -eq 200) {
            $isJson = [bool] $body.Trim()
            try {
                $people = $body | ConvertFrom-Json
            }
            catch {
                $isJson = $false
            }
            if ($isJson) {
                Write-Output "GET $($url.PathAndQuery) -> 200 after $([int] ((Get-Date) - $started).TotalSeconds)s"
                if (-not $NoFact) { Add-ProofFact -Name ROCK_PROOF_API_STATUS -Value '200' }
                Write-Output "Rock returned $(@($people).Count) person record(s)."
                return
            }
            $answer = '200, not JSON'
        }
        Write-Output "GET $($url.PathAndQuery) -> $answer after $([int] ((Get-Date) - $started).TotalSeconds)s"

        # A running Rock that refuses the key will not change its mind.
        $refused = $status -eq 401 -or $status -eq 403
        if ($refused -or (Get-Date) -ge $deadline) {
            if (-not $NoFact) { Add-ProofFact -Name ROCK_PROOF_API_STATUS -Value $answer }
            $excerpt = if ($body.Length -gt 2000) { $body.Substring(0, 2000) } else { $body }
            Write-Output $excerpt
            if ($refused) {
                throw "Rock refused the key with $status."
            }
            throw "Rock did not answer 200 with JSON within $Minutes minutes."
        }
        Start-Sleep -Milliseconds ([int] [Math]::Max(0, [Math]::Min(15000, ($deadline - (Get-Date)).TotalMilliseconds)))
    }
}
finally {
    $client.Dispose()
}
