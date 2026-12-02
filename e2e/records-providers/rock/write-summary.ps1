# Writes the run's result to the job summary: each step's duration and
# outcome, the versions installed, and the API call's status. Runs whether or
# not an earlier step failed, so a failed run still says how far it got.
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'RockProof.psm1')

$lines = @(
    '## Rock runner proof',
    '',
    '| Fact | Value |',
    '|---|---|'
)
$facts = Get-ProofFacts
foreach ($name in $facts.Keys) {
    $value = [Environment]::GetEnvironmentVariable($name)
    $lines += "| $($facts[$name]) | $(if ($value) { $value } else { 'not reached' }) |"
}
$lines += @(
    '',
    '| Step | Duration | Outcome |',
    '|---|---|---|'
)
$timings = Get-ProofTimingsPath
if (Test-Path $timings) {
    foreach ($row in Get-Content -Path $timings) {
        $name, $duration, $outcome = $row -split "`t"
        $lines += "| $name | $duration | $outcome |"
    }
}

Add-Content -Path $env:GITHUB_STEP_SUMMARY -Value ($lines -join "`n")
