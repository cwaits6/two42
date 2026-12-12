# Puts Rock's installer in the empty site, drives it with install-rock.mjs, and
# waits for the installer's own cleanup to swap the Rock application into place.
param(
    [Parameter(Mandatory)] [string] $SitePath,
    [Parameter(Mandatory)] [string] $ExpectedVersion
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'RockProof.psm1')

# The download offered on rockrms.com/self-hosting: Start.aspx and a web.config.
$installerUrl = 'https://storage.rockrms.com/install/installer/rockrms-install.zip'
$zip = Join-Path $env:RUNNER_TEMP 'rockrms-install.zip'
& curl.exe --fail --location --silent --show-error --retry 3 --output $zip $installerUrl
Assert-NativeSuccess -What 'Downloading the Rock installer'
Expand-Archive -Path $zip -DestinationPath $SitePath -Force
Remove-Item -Path (Join-Path $SitePath 'readme.txt') -ErrorAction SilentlyContinue

& node (Join-Path $PSScriptRoot 'install-rock.mjs')
Assert-NativeSuccess -What 'The installer driver'

# Complete.aspx starts a background thread that deletes the installer, moves
# Rock out of its staging folder and writes Rock's web.config.
$rockDll = Join-Path $SitePath 'bin\Rock.dll'
$staging = Join-Path $SitePath 'rock'
$deadline = (Get-Date).AddMinutes(10)
while (-not ((Test-Path $rockDll) -and -not (Test-Path $staging))) {
    if ((Get-Date) -gt $deadline) {
        throw 'The installer did not move Rock into place within 10 minutes.'
    }
    Start-Sleep -Seconds 5
}

$installed = ConvertTo-RockVersion (Get-Item $rockDll).VersionInfo.FileVersion
Write-Output "Rock $installed is installed."
Add-ProofFact -Name ROCK_PROOF_ROCK_VERSION -Value $installed
# The installer ships one version and cannot be told which, so the version
# expected can only say what it ships. A mismatch means it now ships another:
# the recordings and rock-version.txt are of a Rock this run did not build.
if ($ExpectedVersion -ne 'latest' -and $ExpectedVersion -ne $installed) {
    throw "Expected Rock $ExpectedVersion; the installer installed Rock $installed. Set rock-version.txt to $installed and record again."
}
