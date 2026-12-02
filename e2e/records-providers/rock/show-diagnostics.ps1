# Prints what a failed run leaves behind: Rock's newest exceptions, its log
# files, and the web server's recent errors. Every section is best effort, so
# a missing database or folder never hides the sections after it. Rock's
# exception rows also hold form posts and server variables; only the type,
# message and source are printed.
param([Parameter(Mandatory)] [string] $SitePath)

Import-Module (Join-Path $PSScriptRoot 'RockProof.psm1')

Write-Output '--- Rock exception log, newest first ---'
try {
    $query = @"
SELECT STRING_AGG(CAST(CONCAT(CreatedDateTime, ' ', ExceptionType, ': ', Description, ' (', Source, ')') AS nvarchar(max)), CHAR(10)) WITHIN GROUP (ORDER BY Id DESC)
FROM (SELECT TOP 20 Id, CreatedDateTime, ExceptionType, Description, Source FROM dbo.ExceptionLog ORDER BY Id DESC) AS newest
"@
    Write-Output (Invoke-ProofSqlScalar -Query $query -Database $env:ROCK_PROOF_DATABASE)
}
catch {
    Write-Output "Could not read it: $($_.Exception.GetBaseException().Message)"
}

Write-Output '--- Rock log files ---'
Get-ChildItem -Path (Join-Path $SitePath 'App_Data\Logs') -File -ErrorAction SilentlyContinue | ForEach-Object {
    Write-Output "== $($_.Name)"
    try {
        Get-Content -Path $_.FullName -Tail 100 -ErrorAction Stop
    }
    catch {
        Write-Output "Could not read it: $($_.Exception.GetBaseException().Message)"
    }
}

Write-Output '--- Application event log errors ---'
Get-WinEvent -FilterHashtable @{ LogName = 'Application'; Level = 2 } -MaxEvents 20 -ErrorAction SilentlyContinue |
    Format-List TimeCreated, ProviderName, Message | Out-String -Width 200 | Write-Output
