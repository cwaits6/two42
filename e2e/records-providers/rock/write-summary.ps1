# Writes the run's result to the job summary: each step's duration and
# outcome, the versions installed, and the API call's status. Runs whether or
# not an earlier step failed, so a failed run still says how far it got.
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'RockProof.psm1')

function Get-Fact([string] $Name) {
    $value = [Environment]::GetEnvironmentVariable($Name)
    if ($value) { $value } else { 'not reached' }
}

$lines = @(
    '## Rock runner proof',
    '',
    "| Fact | Value |",
    '|---|---|',
    "| Rock version expected | $(Get-Fact 'ROCK_PROOF_EXPECTED_VERSION') ($(Get-Fact 'ROCK_PROOF_EXPECTED_SOURCE')) |",
    "| Rock version installed | $(Get-Fact 'ROCK_PROOF_ROCK_VERSION') |",
    "| SQL Server version | $(Get-Fact 'ROCK_PROOF_SQL_VERSION') |",
    "| ``GET api/People?`$top=1`` | $(Get-Fact 'ROCK_PROOF_API_STATUS') |",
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
