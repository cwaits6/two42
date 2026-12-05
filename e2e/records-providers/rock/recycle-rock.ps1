# Restarts Rock's application pool, which is what Admin > System Information >
# Clear Cache does for security: Rock reads role and permission changes only
# when it rebuilds its cache. The next request starts Rock again.
$ErrorActionPreference = 'Stop'

Import-Module WebAdministration
Restart-WebAppPool -Name 'Rock'
Write-Output "Recycled the Rock application pool."
