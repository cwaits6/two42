# Writes a REST key user into Rock's database before Rock's first start, so the
# role membership is in place when Rock first loads its security caches. The
# key is read from the environment variable named, never from the command line.
param(
    [string] $KeyEnvName = 'ROCK_PROOF_API_KEY',
    [string] $KeyName = 'Runner Proof',
    [string] $RoleGroupGuid = '628C51A8-4613-43ED-A18D-4A6FB999273E',
    [string] $RoleGroupName = 'RSR - Rock Administration',
    # Creates the security role when Rock has none with that Guid.
    [switch] $CreateRole
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'RockProof.psm1')

$personId = Invoke-ProofSqlScript -Path (Join-Path $PSScriptRoot 'create-api-key.sql') -Database (Get-RequiredEnv ROCK_PROOF_DATABASE) -Parameters @{
    ApiKey        = Get-RequiredEnv $KeyEnvName
    KeyName       = $KeyName
    RoleGroupGuid = $RoleGroupGuid
    RoleGroupName = $RoleGroupName
    CreateRole    = [bool] $CreateRole
}
Write-Output "Created the REST key user '$KeyName', person $personId, in '$RoleGroupName'."
