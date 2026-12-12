# Writes the run's result to the job summary: each step's duration and
# outcome, the versions installed, the API call's status and, once the seed's
# check has run, the fixtures it read back and what each key was allowed, then what was recorded
# and how it compares with the committed recordings. Runs
# whether or not an earlier step failed, so a failed run still says how far it
# got. The fixture file it reads holds no key.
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

$manifestPath = Join-Path $env:RUNNER_TEMP 'rock-fixtures.json'
if (Test-Path $manifestPath) {
    # A fixture file this cannot read must not cost the run the rest of its summary.
    try {
        $manifest = Get-Content -Raw -Path $manifestPath | ConvertFrom-Json
        $lines += @(
            '',
            '## Test church',
            '',
            "Fingerprint ``$($manifest.fingerprint)``: the fixtures' names and the facts read back, without Rock's ids. Two runs that seed the same test church print the same value.",
            '',
            '| Fixture | Kind | Name | Rock id |',
            '|---|---|---|---|'
        )
        foreach ($fixture in $manifest.fixtures.PSObject.Properties) {
            $id = $fixture.Value.PSObject.Properties | Where-Object { $_.Name -like '*Id' } | Select-Object -First 1
            $lines += "| $($fixture.Name) | $($fixture.Value.kind) | $($fixture.Value.name) | $($id.Value) |"
        }
        $lines += @(
            '',
            '| Key | Request | Expected | Status | As expected |',
            '|---|---|---|---|---|'
        )
        foreach ($probe in $manifest.probes) {
            $lines += "| $($probe.key) | ``$($probe.request)`` | $($probe.expected) | $($probe.status) | $(if ($probe.ok) { 'yes' } else { 'no' }) |"
        }
        if ($manifest.problems) {
            $lines += @('', '### Not as expected', '')
            foreach ($problem in $manifest.problems) {
                $lines += "- $problem"
            }
        }
    }
    catch {
        $lines += @('', "The fixture file could not be read: $($_.Exception.GetBaseException().Message)")
    }
}

# Written by the recorder: how many requests each recording file answers.
$recordingsPath = Join-Path $env:RUNNER_TEMP 'rock-recordings-summary.md'
if (Test-Path $recordingsPath) {
    $lines += (Get-Content -Raw -Path $recordingsPath).TrimEnd()
}

# Written by the comparison: each recording and field that differs, if any.
$driftPath = Join-Path $env:RUNNER_TEMP 'rock-drift.md'
if (Test-Path $driftPath) {
    $lines += (Get-Content -Raw -Path $driftPath).TrimEnd()
}

Add-Content -Path $env:GITHUB_STEP_SUMMARY -Value ($lines -join "`n")
