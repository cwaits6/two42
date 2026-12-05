# Installs SQL Server 2022 Developer edition, database engine only, with SQL
# authentication on and sa's password from ROCK_PROOF_SQL_PASSWORD. Rock's
# installer only accepts a SQL login.
param(
    [Parameter(Mandatory)] [ValidateSet('download', 'install')] [string] $Stage,
    [string] $IsoPath = (Join-Path $env:RUNNER_TEMP 'sqlserver\SQLServer2022-x64-ENU-Dev.iso')
)

$ErrorActionPreference = 'Stop'

# The Developer edition media Microsoft publishes, with the hash the
# Chocolatey sql-server-2022 package checks it against.
$isoUrl = 'https://download.microsoft.com/download/3/8/d/38de7036-2433-4207-8eae-06e247e17b25/SQLServer2022-x64-ENU-Dev.iso'
$isoSha256 = '80D2CD75DD2B28098C0182F50AD86BD44F9B3A9F357C30FF617480A1497DAFFD'

if ($Stage -eq 'download') {
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $IsoPath) | Out-Null
    & curl.exe --fail --location --silent --show-error --retry 3 --output $IsoPath $isoUrl
    if ($LASTEXITCODE -ne 0) {
        throw "Downloading the SQL Server media failed with code $LASTEXITCODE."
    }
    $actual = (Get-FileHash -Algorithm SHA256 -Path $IsoPath).Hash
    if ($actual -ne $isoSha256) {
        throw "The SQL Server media hash is $actual, expected $isoSha256."
    }
    return
}

if (-not $env:ROCK_PROOF_SQL_PASSWORD) {
    throw 'ROCK_PROOF_SQL_PASSWORD is not set.'
}

Mount-DiskImage -ImagePath $IsoPath -StorageType ISO | Out-Null
try {
    # The drive letter can lag the mount on a virtual machine.
    $volume = $null
    for ($attempt = 0; $attempt -lt 10 -and -not $volume; $attempt++) {
        $volume = Get-DiskImage -ImagePath $IsoPath | Get-Volume -ErrorAction SilentlyContinue |
            Where-Object { $_.DriveLetter } | Select-Object -First 1
        if (-not $volume) { Start-Sleep -Seconds 2 }
    }
    if (-not $volume) {
        throw 'The SQL Server media mounted without a drive letter.'
    }

    $setupArgs = @(
        '/Q',
        '/ACTION=Install',
        '/IACCEPTSQLSERVERLICENSETERMS',
        '/SUPPRESSPRIVACYSTATEMENTNOTICE',
        '/UPDATEENABLED=False',
        '/FEATURES=SQLENGINE',
        '/INSTANCENAME=MSSQLSERVER',
        '/SQLSYSADMINACCOUNTS=BUILTIN\Administrators',
        '/SECURITYMODE=SQL',
        "/SAPWD=$env:ROCK_PROOF_SQL_PASSWORD",
        '/TCPENABLED=1',
        # Hosted runner images can carry a pending-reboot flag from their build.
        '/SkipRules=RebootRequiredCheck'
    )
    $setup = Start-Process -FilePath "$($volume.DriveLetter):\setup.exe" -ArgumentList $setupArgs -Wait -PassThru -NoNewWindow
    if (@(0, 3010) -notcontains $setup.ExitCode) {
        $summary = Get-ChildItem -Path "$env:ProgramFiles\Microsoft SQL Server\*\Setup Bootstrap\Log\Summary.txt" -ErrorAction SilentlyContinue |
            Select-Object -First 1
        if ($summary) {
            Get-Content -Path $summary.FullName | Write-Output
        }
        throw "SQL Server setup exited with code $($setup.ExitCode)."
    }
}
finally {
    Dismount-DiskImage -ImagePath $IsoPath | Out-Null
}

Import-Module (Join-Path $PSScriptRoot 'RockProof.psm1')
$version = Invoke-ProofSqlScalar -Query "SELECT CONCAT(CONVERT(nvarchar(128), SERVERPROPERTY('ProductVersion')), ', ', CONVERT(nvarchar(128), SERVERPROPERTY('Edition')), ', ', CONVERT(nvarchar(128), SERVERPROPERTY('ProductLevel')))"
Write-Output "SQL Server $version"
Add-ProofFact -Name ROCK_PROOF_SQL_VERSION -Value $version
