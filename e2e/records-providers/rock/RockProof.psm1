# Shared helpers for the Rock runner proof. Written for Windows PowerShell 5.1,
# the runner's `powershell` shell, which carries System.Data.SqlClient.

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function New-ProofSecret {
    param([int] $Length = 24)

    $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
    $bytes = New-Object byte[] $Length
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $body = -join ($bytes | ForEach-Object { $alphabet[$_ % $alphabet.Length] })
    # SQL Server's password policy wants upper, lower and digit; a fixed tail
    # guarantees all three whatever the random part drew.
    return "${body}Aa9"
}

function Set-ProofSecret {
    param([Parameter(Mandatory)] [string] $Name)

    $value = New-ProofSecret
    Write-Output "::add-mask::$value"
    Add-Content -Path $env:GITHUB_ENV -Value "$Name=$value"
}

# Every fact the job summary reports, in its order, with its label. Steps
# record them through Add-ProofFact, which refuses a name not listed here, so
# the summary can only miss a fact whose step never ran.
$script:ProofFacts = [ordered] @{
    ROCK_PROOF_EXPECTED_VERSION = 'Rock version expected'
    ROCK_PROOF_EXPECTED_SOURCE  = 'Rock version expected from'
    ROCK_PROOF_ROCK_VERSION     = 'Rock version installed'
    ROCK_PROOF_SQL_VERSION      = 'SQL Server version'
    ROCK_PROOF_API_STATUS       = '`GET api/People?$top=1`'
    ROCK_PROOF_SAMPLE_DATA      = 'Rock''s sample data'
    ROCK_PROOF_SEED             = 'Fixtures seeded'
    ROCK_PROOF_CHECK            = 'Fixtures and keys checked'
    ROCK_PROOF_RECORDINGS       = 'Rock''s answers to two42'
    ROCK_PROOF_DRIFT            = 'Compared with the committed recordings'
}

function Get-ProofFacts {
    return $script:ProofFacts
}

function Add-ProofFact {
    param([Parameter(Mandatory)] [string] $Name, [Parameter(Mandatory)] [string] $Value)

    if (-not $script:ProofFacts.Contains($Name)) {
        throw "$Name is not a fact the summary reports."
    }
    Add-Content -Path $env:GITHUB_ENV -Value "$Name=$Value"
}

function Get-ProofTimingsPath {
    Join-Path $env:RUNNER_TEMP 'rock-proof-steps.tsv'
}

function Invoke-ProofStep {
    param([Parameter(Mandatory)] [string] $Name, [Parameter(Mandatory)] [scriptblock] $Script)

    $timer = [System.Diagnostics.Stopwatch]::StartNew()
    $outcome = 'failed'
    try {
        & $Script
        $outcome = 'passed'
    }
    finally {
        $timer.Stop()
        $elapsed = '{0:hh\:mm\:ss}' -f $timer.Elapsed
        Add-Content -Path (Get-ProofTimingsPath) -Value "$Name`t$elapsed`t$outcome"
    }
}

function Assert-NativeSuccess {
    param([Parameter(Mandatory)] [string] $What, [int[]] $Allowed = @(0))

    if ($Allowed -notcontains $LASTEXITCODE) {
        throw "$What exited with code $LASTEXITCODE."
    }
}

function Get-RequiredEnv {
    param([Parameter(Mandatory)] [string] $Name)

    $value = [Environment]::GetEnvironmentVariable($Name)
    if (-not $value) {
        throw "$Name is not set."
    }
    return $value
}

function New-ProofSqlConnection {
    param([string] $Database = 'master')

    $builder = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
    $builder['Data Source'] = Get-RequiredEnv ROCK_PROOF_SQL_SERVER
    $builder['Initial Catalog'] = $Database
    $builder['User ID'] = Get-RequiredEnv ROCK_PROOF_SQL_USER
    $builder['Password'] = $env:ROCK_PROOF_SQL_PASSWORD
    $connection = New-Object System.Data.SqlClient.SqlConnection $builder.ConnectionString
    $connection.Open()
    return $connection
}

function Invoke-ProofSqlScalar {
    param([Parameter(Mandatory)] [string] $Query, [string] $Database = 'master')

    $connection = New-ProofSqlConnection -Database $Database
    try {
        $command = $connection.CreateCommand()
        $command.CommandText = $Query
        return $command.ExecuteScalar()
    }
    finally {
        $connection.Dispose()
    }
}

# Runs a script that uses GO batch separators on one connection, so a temporary
# procedure created in an early batch is still there for the later ones. A
# parameter is bound only to the batches that name it, which keeps a batch
# that defines a procedure out of sp_executesql, where SqlClient sends any
# command that carries parameters.
function Invoke-ProofSqlScript {
    param(
        [Parameter(Mandatory)] [string] $Path,
        [Parameter(Mandatory)] [string] $Database,
        [hashtable] $Parameters = @{}
    )

    $batches = [regex]::Split((Get-Content -Raw -Path $Path), '(?im)^\s*GO\s*$') |
        Where-Object { $_.Trim() }
    $connection = New-ProofSqlConnection -Database $Database
    try {
        $result = $null
        foreach ($batch in $batches) {
            $command = $connection.CreateCommand()
            $command.CommandText = $batch
            $command.CommandTimeout = 300
            foreach ($name in $Parameters.Keys) {
                if ($batch -notmatch "@$name\b") { continue }
                [void] $command.Parameters.AddWithValue("@$name", $Parameters[$name])
            }
            $result = $command.ExecuteScalar()
        }
        return $result
    }
    finally {
        $connection.Dispose()
    }
}

# Rock numbered its releases 1.N up to 1.16 (Rock 16) and N from Rock 17 on,
# so a leading 1 is dropped. Trailing zero parts are dropped so 19.3.4 and
# 19.3.4.0 agree.
function ConvertTo-RockVersion {
    param([Parameter(Mandatory)] [AllowEmptyString()] [string] $Version)

    $text = $Version.Trim() -replace '^[vV]', ''
    if ($text -notmatch '^\d+(\.\d+)*$') {
        throw "'$Version' is not a Rock version."
    }
    $parts = [System.Collections.Generic.List[int]]::new([int[]] $text.Split('.'))
    if ($parts.Count -ge 2 -and $parts[0] -eq 1) {
        $parts.RemoveAt(0)
    }
    while ($parts.Count -gt 1 -and $parts[$parts.Count - 1] -eq 0) {
        $parts.RemoveAt($parts.Count - 1)
    }
    return ($parts -join '.')
}

# The pinned file wins over the dispatch input; `latest` means whatever the
# Rock installer ships, which is the only release it can install.
function Resolve-ExpectedRockVersion {
    param([Parameter(Mandatory)] [string] $VersionFile, [string] $RequestedVersion)

    if (Test-Path -LiteralPath $VersionFile) {
        $pinned = "$(Get-Content -Raw -LiteralPath $VersionFile)".Trim()
        if (-not $pinned) {
            throw "$VersionFile is empty."
        }
        return [pscustomobject] @{ Version = (ConvertTo-RockVersion $pinned); Source = 'rock-version.txt' }
    }
    $requested = "$RequestedVersion".Trim()
    if (-not $requested -or $requested -eq 'latest') {
        return [pscustomobject] @{ Version = 'latest'; Source = 'workflow input' }
    }
    return [pscustomobject] @{ Version = (ConvertTo-RockVersion $requested); Source = 'workflow input' }
}

Export-ModuleMember -Function New-ProofSecret, Set-ProofSecret, Get-ProofFacts, Add-ProofFact, Get-RequiredEnv, Get-ProofTimingsPath,
    Invoke-ProofStep, Assert-NativeSuccess, Invoke-ProofSqlScalar, Invoke-ProofSqlScript,
    ConvertTo-RockVersion, Resolve-ExpectedRockVersion
