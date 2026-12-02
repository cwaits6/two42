# Adds the IIS role services Rock's hosting guide lists, then an empty site
# with its own application pool for the installer to fill.
param(
    [Parameter(Mandatory)] [string] $SitePath,
    [Parameter(Mandatory)] [int] $Port
)

$ErrorActionPreference = 'Stop'

$features = @(
    'Web-Server',
    'Web-Dyn-Compression',
    'Web-WebSockets',
    'Web-Asp-Net45',
    'Web-AppInit'
)
$result = Install-WindowsFeature -Name $features
if (-not $result.Success) {
    throw "Install-WindowsFeature failed: $($result.ExitCode)."
}
Get-WindowsFeature -Name $features | Format-Table Name, InstallState -AutoSize | Out-String | Write-Output

Import-Module WebAdministration

New-Item -ItemType Directory -Force -Path $SitePath | Out-Null
New-WebAppPool -Name 'Rock' | Out-Null
Set-ItemProperty -Path 'IIS:\AppPools\Rock' -Name managedRuntimeVersion -Value 'v4.0'
Set-ItemProperty -Path 'IIS:\AppPools\Rock' -Name managedPipelineMode -Value 'Integrated'
# Rock's first start runs its migrations inside the first request; the default
# 90-second ping would recycle the worker partway through.
Set-ItemProperty -Path 'IIS:\AppPools\Rock' -Name processModel.pingingEnabled -Value $false
New-Website -Name 'Rock' -PhysicalPath $SitePath -Port $Port -ApplicationPool 'Rock' | Out-Null

# The installer writes the whole application into the site folder.
& icacls.exe $SitePath /grant 'IIS AppPool\Rock:(OI)(CI)M' | Out-Null
if ($LASTEXITCODE -ne 0) {
    throw "icacls exited with code $LASTEXITCODE."
}

Start-Website -Name 'Rock'
