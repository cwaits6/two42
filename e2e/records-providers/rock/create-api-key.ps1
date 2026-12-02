# Writes a REST key user into Rock's database before Rock's first start, so the
# role membership is in place when Rock first loads its security caches.
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'RockProof.psm1')

if (-not $env:ROCK_PROOF_API_KEY) {
    throw 'ROCK_PROOF_API_KEY is not set.'
}
$personId = Invoke-ProofSqlScript -Path (Join-Path $PSScriptRoot 'create-api-key.sql') -Database 'Rock' -Parameters @{
    ApiKey  = $env:ROCK_PROOF_API_KEY
    KeyName = 'Runner Proof'
}
Write-Output "Created the REST key user, person $personId."
