# Step 7, read-only local diagnostic. This script does NOT enable a restriction.
# It never changes registry values, account rights, services, scheduled tasks,
# AppLocker, Explorer, the shell, Defender, Settings, or user data.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$edition = 'UNKNOWN'
$build = 'UNKNOWN'
$displayVersion = 'UNKNOWN'
try {
    $os = Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
    if ($os.EditionID) { $edition = [string]$os.EditionID }
    if ($os.CurrentBuildNumber) { $build = [string]$os.CurrentBuildNumber }
    if ($os.DisplayVersion) { $displayVersion = [string]$os.DisplayVersion }
} catch { } # Unknown is a blocker, never a reason to try an unsafe fallback.
$languageMode = [string]$ExecutionContext.SessionState.LanguageMode
$isAdmin = 'UNKNOWN'
# In ConstrainedLanguage, .NET method calls are forbidden. Do not ask the user
# to weaken that policy merely to run a diagnostic. Report unknown instead.
if ($languageMode -eq 'FullLanguage') {
    try {
        $principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
        $isAdmin = [string]$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    } catch { }
}
# Read-only capability probes. Do not start the service, set a policy, or
# print existing rules/usernames; availability is not proof of enforcement.
$appLockerReadCommandPresent = $false
$appLockerTestCommandPresent = $false
$appLockerLocalPolicyReadable = 'NOT_CHECKED'
$appIdentityServiceStatus = 'UNKNOWN'
$appIdentityServiceStartType = 'UNKNOWN'
try { $appLockerReadCommandPresent = $null -ne (Get-Command -Name Get-AppLockerPolicy -ErrorAction SilentlyContinue) } catch { }
try { $appLockerTestCommandPresent = $null -ne (Get-Command -Name Test-AppLockerPolicy -ErrorAction SilentlyContinue) } catch { }
if ($appLockerReadCommandPresent) {
    # Reading -Local changes nothing. Discard the rules: they may include
    # account SIDs and file paths. A failed non-admin read proves neither
    # that policy is absent nor that enforcement is unsupported.
    try {
        $null = Get-AppLockerPolicy -Local -ErrorAction Stop
        $appLockerLocalPolicyReadable = 'YES'
    } catch { $appLockerLocalPolicyReadable = 'NO_OR_ACCESS_DENIED' }
}
try {
    $identityService = Get-Service -Name AppIDSvc -ErrorAction SilentlyContinue
    if ($null -ne $identityService) {
        $appIdentityServiceStatus = [string]$identityService.Status
        $appIdentityServiceStartType = [string]$identityService.StartType
    }
} catch { }
# Plain text avoids object constructors and method calls in ConstrainedLanguage.
# Only capabilities are printed; never output the local policy, users or paths.
Write-Output 'status: BLOCKED - no OS restriction was applied'
Write-Output "languageMode: $languageMode"
Write-Output "edition: $edition"
Write-Output "version: $displayVersion"
Write-Output "build: $build"
Write-Output "currentLoginIsAdmin: $isAdmin"
Write-Output "appLockerReadCommandPresent: $appLockerReadCommandPresent"
Write-Output "appLockerTestCommandPresent: $appLockerTestCommandPresent"
Write-Output "appLockerLocalPolicyReadable: $appLockerLocalPolicyReadable"
Write-Output "appIdentityServiceStatus: $appIdentityServiceStatus"
Write-Output "appIdentityServiceStartType: $appIdentityServiceStartType"
Write-Output 'Interpretation: a readable policy or running service does not prove enforcement.'
Write-Output 'The score is informational. No account isolation or safe timed rollback has been verified.'
