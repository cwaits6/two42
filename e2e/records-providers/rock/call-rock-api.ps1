# Calls GET api/People?$top=1 with the key until Rock answers 200. The first
# request also starts Rock, which runs its remaining migrations inside it, so
# early attempts can time out or answer with an error page.
param(
    [Parameter(Mandatory)] [string] $SiteUrl,
    [int] $Minutes = 40
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'RockProof.psm1')
Add-Type -AssemblyName System.Net.Http

if (-not $env:ROCK_PROOF_API_KEY) {
    throw 'ROCK_PROOF_API_KEY is not set.'
}

$client = New-Object System.Net.Http.HttpClient
$client.Timeout = [TimeSpan]::FromMinutes(15)
$client.DefaultRequestHeaders.Add('Authorization-Token', $env:ROCK_PROOF_API_KEY)
$url = [Uri]::new([Uri] $SiteUrl, 'api/People?$top=1')
$deadline = (Get-Date).AddMinutes($Minutes)

try {
    while ($true) {
        $started = Get-Date
        $status = $null
        $body = ''
        try {
            $response = $client.GetAsync($url).GetAwaiter().GetResult()
            $status = [int] $response.StatusCode
            $body = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        }
        catch {
            $body = $_.Exception.GetBaseException().Message
        }
        $seconds = [int] ((Get-Date) - $started).TotalSeconds
        Write-Output "GET $($url.PathAndQuery) -> $(if ($status) { $status } else { 'no response' }) after ${seconds}s"

        if ($status -eq 200) {
            Add-ProofFact -Name ROCK_PROOF_API_STATUS -Value $status
            $people = $body | ConvertFrom-Json
            Write-Output "Rock returned $($people.Count) person record(s)."
            return
        }
        # A running Rock that refuses the key will not change its mind.
        $refused = $status -eq 401 -or $status -eq 403
        if ($refused -or (Get-Date) -gt $deadline) {
            Add-ProofFact -Name ROCK_PROOF_API_STATUS -Value $(if ($status) { $status } else { 'no response' })
            $excerpt = if ($body.Length -gt 2000) { $body.Substring(0, 2000) } else { $body }
            Write-Output $excerpt
            if ($refused) {
                throw "Rock refused the key with $status."
            }
            throw "Rock did not answer 200 within $Minutes minutes."
        }
        Start-Sleep -Seconds 15
    }
}
finally {
    $client.Dispose()
}
