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

function Add-ProofFact {
    param([Parameter(Mandatory)] [string] $Name, [Parameter(Mandatory)] [string] $Value)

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

function New-ProofSqlConnection {
    param([string] $Database = 'master')

    $builder = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
    $builder['Data Source'] = 'localhost'
    $builder['Initial Catalog'] = $Database
    $builder['User ID'] = 'sa'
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

Export-ModuleMember -Function New-ProofSecret, Set-ProofSecret, Add-ProofFact, Get-ProofTimingsPath,
    Invoke-ProofStep, Assert-NativeSuccess, Invoke-ProofSqlScalar, Invoke-ProofSqlScript,
    ConvertTo-RockVersion, Resolve-ExpectedRockVersion
