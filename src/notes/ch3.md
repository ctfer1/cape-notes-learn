# Active Directory PowerView
PowerView and its .NET cousin SharpView are probably the two most important enumeration tools you'll use on AD engagements. Yeah, BloodHound gives you the pretty graphs. Yeah, CrackMapExec is amazing for smashing through hosts. But when it comes to drilling into a specific user, group, ACL, or trust relationship from a Windows box — PowerView and SharpView are hard to beat.
This module's all about getting comfortable with these two tools. We'll walk through every category of function, then apply them systematically across users, groups, computers, ACLs, GPOs, and trusts. By the end you should be able to map out an entire AD environment from a compromised workstation.
> PowerView comes from the (now-deprecated) PowerSploit toolkit. SharpView is the .NET port — same functions, same arguments, but outputs strings instead of PowerShell objects. That means you can't pipe SharpView output to `Select-Object` as easily. Know both — sometimes you can't run PowerShell, sometimes you can't drop an exe.
---
## Tools of the Trade
Before we get into PowerView specifically, here's the full toolbox of AD enumeration tools worth knowing. You won't use all of them on every engagement, but understanding what each does — and where they overlap — makes you way more effective.
| Tool | What It Does |
| --- | --- |
| **BloodHound** | Visual AD relationship mapping. Uses SharpHound (PowerShell or C#) to ingest data, then displays it in a Neo4j-backed GUI for graphical analysis. |
| **BloodHound.py** | Python-based BloodHound ingestor built on Impacket. Runs from a non-domain-joined box. Output ingests into BloodHound 3.0. |
| **PowerView / SharpView** | PowerShell + .NET AD enumeration tools. Replace various `net *` commands and go way deeper. Great for targeted checks — Kerberoastable users, delegation, ACLs, etc. |
| **CrackMapExec (CME)** | Enumeration, attack, and post-exploitation toolkit. Lives off the land with SMB, WMI, WinRM, and more. |
| **PingCastle** | AD security auditing tool based on a risk assessment and maturity framework (CMMI-adapted). |
| **PowerUpSQL** | SQL Server discovery, config auditing, priv esc, and post-exploitation. |
| **Snaffler** | Hunts for credentials and sensitive data on accessible file shares. |
| **Group3r** | Audits AD Group Policy Objects for security misconfigurations. |
| **MailSniper** | Searches Exchange mailboxes for sensitive keywords. Also handles password spraying, user enumeration, and GAL extraction from OWA/EWS. |
| **windapsearch** | Python script for LDAP-based enumeration of users, groups, and computers. |
| **ADRecon** | Extracts AD data and exports to Excel with summary views for quick analysis. |
| **AD Explorer** | Sysinternals AD viewer/editor. Snapshot AD databases for offline analysis and compare snapshots to find changes. |
---
## PowerView & SharpView Overview
Both tools use the exact same function names and arguments, but there are some differences worth knowing up front:
- **PowerView** uses PowerShell AD hooks and Win32 API functions. Outputs PowerShell objects, so you get full `Select-Object`, `Where-Object`, and pipeline support.
- **SharpView** is a .NET port — outputs strings, not objects. You can't easily pipe output to `Select` or filter with `Where`. But it's a standalone exe, which matters when PowerShell's locked down.
- SharpView doesn't have every PowerSploit feature, so some PowerView-only commands won't work in SharpView.
Quick example — the familiar `net accounts` command:
```plaintext
C:\htb> net accounts

Force user logoff how long after time expires?:       Never
Minimum password age (days):                          1
Maximum password age (days):                          Unlimited
Minimum password length:                              7
Length of password history maintained:                24
Lockout threshold:                                    Never
Lockout duration (minutes):                           30
Lockout observation window (minutes):                 30
Computer role:                                        PRIMARY
```
PowerView's `Get-DomainPolicy` gives you the same info (and more) in a structured format:
```powershell
PS C:\htb> Get-DomainPolicy

SystemAccess   : @{MinimumPasswordAge=1; MaximumPasswordAge=-1;
                 MinimumPasswordLength=7; PasswordComplexity=0;
                 PasswordHistorySize=24; LockoutBadCount=0;
                 ForceLogoffWhenHourExpire=0; ClearTextPassword=0}

KerberosPolicy : @{MaxTicketAge=10; MaxRenewAge=7; MaxServiceAge=600;
                 MaxClockSkew=5; TicketValidateClient=1}
```
The function categories break down into six buckets. We'll walk through each one.
---
## Misc Functions
The misc functions are your Swiss-army-knife utilities — SID/name conversions, UAC decoding, token impersonation, and Kerberoasting helpers.
| Function | Description |
| --- | --- |
| `Export-PowerViewCSV` | Thread-safe CSV append |
| `Resolve-IPAddress` | Resolves hostname to IP |
| `ConvertTo-SID` | Converts user/group name to SID |
| `ConvertFrom-SID` | Converts a SID back to a user/group name |
| `Convert-ADName` | Converts object names between formats |
| `ConvertFrom-UACValue` | Converts UAC int to human-readable form |
| `Add-RemoteConnection` | Pseudo-mounts a connection to a remote path |
| `Remove-RemoteConnection` | Destroys a connection from Add-RemoteConnection |
| `Invoke-UserImpersonation` | Creates a "runas /netonly" logon and impersonates the token |
| `Invoke-RevertToSelf` | Reverts token impersonation |
| `Get-DomainSPNTicket` | Requests a Kerberos ticket for a specified SPN |
| `Invoke-Kerberoast` | Requests service tickets for Kerberoastable accounts |
| `Get-PathAcl` | Gets ACLs for a local/remote file path with optional group recursion |
### SID <-> Name Conversion
Converting between usernames and SIDs comes up constantly. You'll do this dozens of times per engagement.
```powershell
# Name to SID
PS C:\htb> .\SharpView.exe ConvertTo-SID -Name sally.jones
S-1-5-21-2974783224-3764228556-2640795941-1724

# SID back to name
PS C:\htb> .\SharpView.exe Convert-ADName -ObjectName S-1-5-21-2974783224-3764228556-2640795941-1724
INLANEFREIGHT\sally.jones
```
### Decoding UAC Values
UAC values come back as integers, which is useless at a glance. The `ConvertFrom-UACValue` function makes them human-readable. The `-showall` flag shows every possible UAC flag and marks the active ones with `+` — great for a cheat sheet.
```powershell
PS C:\htb> Get-DomainUser harry.jones | ConvertFrom-UACValue -showall

Name                           Value
----                           -----
SCRIPT                         1
ACCOUNTDISABLE                 2
HOMEDIR_REQUIRED               8
LOCKOUT                        16
PASSWD_NOTREQD                 32+
PASSWD_CANT_CHANGE             64
ENCRYPTED_TEXT_PWD_ALLOWED     128
TEMP_DUPLICATE_ACCOUNT         256
NORMAL_ACCOUNT                 512+
INTERDOMAIN_TRUST_ACCOUNT      2048
WORKSTATION_TRUST_ACCOUNT      4096
SERVER_TRUST_ACCOUNT           8192
DONT_EXPIRE_PASSWORD           65536+
MNS_LOGON_ACCOUNT              131072
SMARTCARD_REQUIRED             262144
TRUSTED_FOR_DELEGATION         524288
NOT_DELEGATED                  1048576
USE_DES_KEY_ONLY               2097152
DONT_REQ_PREAUTH               4194304
PASSWORD_EXPIRED               8388608
TRUSTED_TO_AUTH_FOR_DELEGATION 16777216
PARTIAL_SECRETS_ACCOUNT        67108864
```
---
## Domain / LDAP Functions
This is the biggest and most important group. These functions query AD directly and let you enumerate basically every object type — users, groups, computers, OUs, subnets, ACLs, you name it.
| Function | Description |
| --- | --- |
| `Get-DomainDNSZone` | Enumerates AD DNS zones |
| `Get-DomainDNSRecord` | Enumerates AD DNS records for a given zone |
| `Get-Domain` | Returns the domain object for the current/specified domain |
| `Get-DomainController` | Returns domain controllers |
| `Get-Forest` | Returns the forest object |
| `Get-ForestDomain` | Returns all domains in the forest |
| `Get-ForestGlobalCatalog` | Returns all global catalogs in the forest |
| `Find-DomainObjectPropertyOutlier` | Finds objects with "outlier" properties set |
| `Get-DomainUser` | Returns all/specific user objects |
| `New-DomainUser` | Creates a new domain user (needs appropriate perms) |
| `Set-DomainUserPassword` | Sets password for a given user identity |
| `Get-DomainUserEvent` | Enumerates 4624 logon events |
| `Get-DomainComputer` | Returns all/specific computer objects |
| `Get-DomainObject` | Returns all/specified domain objects |
| `Set-DomainObject` | Modifies a property on an AD object |
| `Get-DomainObjectAcl` | Returns ACLs for a specific AD object |
| `Add-DomainObjectAcl` | Adds an ACL for a specific AD object |
| `Find-InterestingDomainAcl` | Finds object ACLs with modification rights set to non-built-in objects |
| `Get-DomainOU` | Searches for all/specific OUs |
| `Get-DomainSite` | Searches for all/specific AD sites |
| `Get-DomainSubnet` | Searches for all/specific subnets |
| `Get-DomainSID` | Returns the SID for the current/specified domain |
| `Get-DomainGroup` | Returns all/specific group objects |
| `New-DomainGroup` | Creates a new domain group |
| `Get-DomainManagedSecurityGroup` | Returns security groups that have a manager set |
| `Get-DomainGroupMember` | Returns members of a specific group |
| `Add-DomainGroupMember` | Adds a user/group to an existing domain group |
| `Get-DomainFileServer` | Returns servers likely functioning as file servers |
| `Get-DomainDFSShare` | Returns DFS shares for the domain |
### Getting the Lay of the Land
`Get-Domain` is usually your first command — it tells you the domain name, child domains, DC info, and FSMO roles.
```powershell
PS C:\htb> .\SharpView.exe Get-Domain

Forest                         : INLANEFREIGHT.LOCAL
DomainControllers              : {DC01.INLANEFREIGHT.LOCAL}
Children                       : {LOGISTICS.INLANEFREIGHT.LOCAL}
DomainMode                     : Unknown
DomainModeLevel                : 7
PdcRoleOwner                   : DC01.INLANEFREIGHT.LOCAL
RidRoleOwner                   : DC01.INLANEFREIGHT.LOCAL
InfrastructureRoleOwner        : DC01.INLANEFREIGHT.LOCAL
Name                           : INLANEFREIGHT.LOCAL
```
Then map out the OU structure with `Get-DomainOU`. This tells you how the domain is organized — which is super helpful for understanding what's where.
```powershell
PS C:\htb> .\SharpView.exe Get-DomainOU | findstr /b "name"

name                           : Domain Controllers
name                           : Admin
name                           : Employees
name                           : Servers
name                           : Workstations
name                           : Help Desk
name                           : Executives
name                           : IT
name                           : Service Accounts
name                           : Developers
name                           : Contractors
...
```
---
## GPO Functions
| Function | Description |
| --- | --- |
| `Get-DomainGPO` | Returns all/specific GPOs |
| `Get-DomainGPOLocalGroup` | Returns GPOs that modify local group memberships via Restricted Groups or GP Preferences |
| `Get-DomainGPOUserLocalGroupMapping` | Enumerates machines where a user/group is in a specific local group via GPO correlation |
| `Get-DomainGPOComputerLocalGroupMapping` | Takes a computer/GPO and finds which users/groups are in specific local groups via GPO |
| `Get-DomainPolicy` | Returns the default domain policy or DC policy |
Quick list of all GPO display names — the names alone tell you a lot about the security posture:
```powershell
PS C:\htb> .\SharpView.exe Get-DomainGPO | findstr displayname

displayname                    : Default Domain Policy
displayname                    : Default Domain Controllers Policy
displayname                    : LAPS Install
displayname                    : LAPS
displayname                    : Disable LM Hash
displayname                    : Disable CMD.exe
displayname                    : Disallow removable media
displayname                    : Prevent software installs
displayname                    : Disable guest account
displayname                    : Disable SMBv1
displayname                    : Map home drive
displayname                    : Applocker
displayname                    : Fine-grained password policy
displayname                    : Audit Policy
displayname                    : PowerShell logging
displayname                    : Disable Defender
```
Check which GPOs apply to a specific computer — helps you figure out what controls you're up against:
```powershell
PS C:\htb> Get-DomainGPO -ComputerIdentity WS01 | select displayname

displayname
-----------
LAPS
Default Domain Policy
```
---
## Computer Enumeration Functions
| Function | Description |
| --- | --- |
| `Get-NetLocalGroup` | Enumerates local groups on local/remote machine |
| `Get-NetLocalGroupMember` | Enumerates members of a specific local group |
| `Get-NetShare` | Returns open shares on local/remote machine |
| `Get-NetLoggedon` | Returns users logged on to local/remote machine |
| `Get-NetSession` | Returns session info for local/remote machine |
| `Get-RegLoggedOn` | Returns who's logged on via remote registry keys |
| `Get-NetRDPSession` | Returns RDP/session info for local/remote machine |
| `Test-AdminAccess` | Tests if current user has admin access to local/remote machine |
| `Get-NetComputerSiteName` | Returns the AD site for a machine |
| `Get-WMIRegProxy` | Enumerates proxy server and WPAD contents |
| `Get-WMIRegLastLoggedOn` | Returns last user who logged onto a machine |
| `Get-WMIRegCachedRDPConnection` | Returns outgoing RDP connection info |
| `Get-WMIRegMountedDrive` | Returns saved network mounted drives |
| `Get-WMIProcess` | Returns processes and their owners |
| `Find-InterestingFile` | Searches for files matching specified criteria |
The `Test-AdminAccess` function is one you'll use a lot — it tells you instantly if your current user has local admin on a remote box:
```powershell
PS C:\htb> Test-AdminAccess -ComputerName SQL01

ComputerName IsAdmin
------------ -------
SQL01           True
```
Enumerating shares is always worth doing. You'd be shocked what people leave sitting on open shares.
```powershell
PS C:\htb> .\SharpView.exe Get-NetShare -ComputerName DC01

Name                           : ADMIN$
Type                           : 2147483648
Remark                         : Remote Admin
ComputerName                   : DC01

Name                           : Department Shares
Type                           : 0
Remark                         :
ComputerName                   : DC01
```
---
## Threaded Meta-Functions
These are the heavy hitters — they iterate across the domain and correlate data for you. They're slower (they touch many hosts), but the output is gold.
| Function | Description |
| --- | --- |
| `Find-DomainUserLocation` | Finds machines where specific users are logged in |
| `Find-DomainProcess` | Finds machines where specific processes are running |
| `Find-DomainUserEvent` | Finds logon events for specified users |
| `Find-DomainShare` | Finds reachable shares on domain machines |
| `Find-InterestingDomainShareFile` | Searches for interesting files on readable shares |
| `Find-LocalAdminAccess` | Finds machines where current user has local admin |
| `Find-DomainLocalGroupMember` | Enumerates members of specified local groups across machines |
`Find-DomainUserLocation` is especially useful — it tells you exactly which machines privileged users are logged into right now:
```powershell
PS C:\htb> Find-DomainUserLocation

UserDomain      : INLANEFREIGHT
UserName        : Administrator
ComputerName    : DC01.INLANEFREIGHT.LOCAL
IPAddress       : 172.16.1.3

UserDomain      : INLANEFREIGHT
UserName        : harry.jones
ComputerName    : SQL01.INLANEFREIGHT.LOCAL
IPAddress       : 172.16.1.30

UserDomain      : INLANEFREIGHT
UserName        : cliff.moore
ComputerName    : WS01.INLANEFREIGHT.LOCAL
IPAddress       : 172.16.1.40
```
---
## Domain Trust Functions
| Function | Description |
| --- | --- |
| `Get-DomainTrust` | Returns all domain trusts for current/specified domain |
| `Get-ForestTrust` | Returns all forest trusts for current/specified forest |
| `Get-DomainForeignUser` | Enumerates users in groups outside their own domain |
| `Get-DomainForeignGroupMember` | Enumerates groups with users from outside the group's domain |
| `Get-DomainTrustMapping` | Enumerates all trusts for current domain, then recursively enumerates trusts for each discovered domain |
```powershell
PS C:\htb> Get-DomainTrust

SourceName      : INLANEFREIGHT.LOCAL
TargetName      : LOGISTICS.INLANEFREIGHT.LOCAL
TrustType       : WINDOWS_ACTIVE_DIRECTORY
TrustAttributes : WITHIN_FOREST
TrustDirection  : Bidirectional

SourceName      : INLANEFREIGHT.LOCAL
TargetName      : freightlogistics.local
TrustType       : WINDOWS_ACTIVE_DIRECTORY
TrustAttributes : FOREST_TRANSITIVE
TrustDirection  : Bidirectional
```
---
## Enumerating AD Users
Users are arguably the most important objects to enumerate. They have access, they have credentials, they're your path through the network. Start with a count to get a feel for the size of the domain:
```powershell
PS C:\htb> (Get-DomainUser).count

1038
```
1038 users in this domain. You can check every flag and parameter `Get-DomainUser` accepts with the `-Help` flag:
```powershell
PS C:\htb> .\SharpView.exe Get-DomainUser -Help

Get_DomainUser -Identity <String[]> -SamAccountName <String[]>
-SPN <Boolean> -AdminCount <Boolean> -AllowDelegation <Boolean>
-TrustedToAuth <Boolean> -PreauthNotRequired <Boolean>
-KerberosPreauthNotRequired <Boolean> -Domain <String>
-LDAPFilter <String> -Properties <String[]> -SearchBase <String>
-Server <String> -SearchScope <SearchScope> ...
```
### Key Properties to Gather
For any user, these are the properties that matter most. Grab them all at once:
```powershell
PS C:\htb> Get-DomainUser -Identity harry.jones -Domain inlanefreight.local | Select-Object -Property name,samaccountname,description,memberof,whencreated,pwdlastset,lastlogontimestamp,accountexpires,admincount,userprincipalname,serviceprincipalname,mail,useraccountcontrol

name                 : Harry Jones
samaccountname       : harry.jones
description          :
memberof             : {CN=Network Team,..., CN=Help Desk,...,
                       CN=LAPS Admins,...}
whencreated          : 7/27/2020 7:35:59 PM
pwdlastset           : 7/30/2020 2:33:04 PM
lastlogontimestamp   : 8/9/2020 10:52:42 PM
accountexpires       : 12/31/1600 7:00:00 PM
admincount           : 1
userprincipalname    : harry.jones@inlanefreight
serviceprincipalname :
useraccountcontrol   : PASSWD_NOTREQD, NORMAL_ACCOUNT,
                       DONT_EXPIRE_PASSWORD
```
Always export the full user listing to CSV for offline processing — you'll reference this throughout the engagement:
```powershell
PS C:\htb> Get-DomainUser * -Domain inlanefreight.local | Select-Object -Property name,samaccountname,description,memberof,whencreated,pwdlastset,lastlogontimestamp,accountexpires,admincount,userprincipalname,serviceprincipalname,mail,useraccountcontrol | Export-Csv .\inlanefreight_users.csv -NoTypeInformation
```
### ASREPRoastable Users
Users that don't require Kerberos pre-authentication can be ASREPRoasted — the AS-REP comes back with a hash you can crack offline. Always check for these.
```powershell
PS C:\htb> .\SharpView.exe Get-DomainUser -KerberosPreauthNotRequired -Properties samaccountname,useraccountcontrol,memberof

# filter string: (&(samAccountType=805306368)
# (userAccountControl:1.2.840.113556.1.4.803:=4194304))

useraccountcontrol : PASSWD_NOTREQD, NORMAL_ACCOUNT,
                     DONT_EXPIRE_PASSWORD, DONT_REQ_PREAUTH
samaccountname     : amber.smith
memberof           : {CN=Help Desk,...}

useraccountcontrol : PASSWD_NOTREQD, NORMAL_ACCOUNT,
                     DONT_EXPIRE_PASSWORD, DONT_REQ_PREAUTH
samaccountname     : jenna.smith
memberof           : {CN=Schema Admins,...}
```
> `jenna.smith` — Schema Admin with DONT_REQ_PREAUTH set. AS-REP Roast this account and crack the hash offline. If the password is weak, you've got Schema Admin access without ever touching a DC.
### Constrained & Unconstrained Delegation
Check for users trusted for constrained delegation:
```powershell
PS C:\htb> .\SharpView.exe Get-DomainUser -TrustedToAuth -Properties samaccountname,useraccountcontrol,memberof

useraccountcontrol : NORMAL_ACCOUNT
samaccountname     : sqlprod
memberof           : {CN=Protected Users,...}

useraccountcontrol : PASSWD_NOTREQD, NORMAL_ACCOUNT, DONT_EXPIRE_PASSWORD
samaccountname     : adam.jones
```
And unconstrained delegation — you can use an LDAP filter directly for this:
```powershell
PS C:\htb> .\SharpView.exe Get-DomainUser -LDAPFilter "(userAccountControl:1.2.840.113556.1.4.803:=524288)"

useraccountcontrol : NORMAL_ACCOUNT, TRUSTED_FOR_DELEGATION
name               : sqldev
samaccountname     : sqldev
ServicePrincipalName : CIFS/roguecomputer.inlanefreight.local
```
### Passwords in Descriptions
This is one of those checks that sounds too dumb to work, but it works all the time. Admins literally put passwords in the description field.
```powershell
PS C:\htb> Get-DomainUser -Properties samaccountname,description | Where {$_.description -ne $null}

samaccountname description
-------------- -----------
Administrator  Built-in account for administering the computer/domain
Guest          Built-in account for guest access to the computer/domain
krbtgt         Key Distribution Center Service Account
svc-sccm       **Do not change password** 03/04/2015 N3ssu$_svc2014!
```
Right there — `svc-sccm` has its password sitting in the description field: `N3ssu$_svc2014!`. Free credentials.
### Kerberoastable Users (SPN Set)
Users with SPNs can be Kerberoasted — you request a service ticket and crack the hash offline. Always enumerate these:
```powershell
PS C:\htb> .\SharpView.exe Get-DomainUser -SPN -Properties samaccountname,memberof,serviceprincipalname

samaccountname     : sqldev
memberof           : {CN=Protected Users,...}
ServicePrincipalName : CIFS/roguecomputer.inlanefreight.local

samaccountname     : adam.jones
ServicePrincipalName : IIS_dev/inlanefreight.local:80

samaccountname     : sqlqa
memberof           : {CN=Domain Admins,...}
ServicePrincipalName : MSSQL_svc_qa/inlanefreight.local:1443

samaccountname     : sqlprod
memberof           : {CN=Protected Users,...}
ServicePrincipalName : MSSQLSvc/sql01:1433
```
> `sqlqa` is in **Domain Admins** and has an SPN? If you can crack that ticket, you own the domain.
### Foreign Domain Users
Check for users from other domains that have group memberships in yours. This can reveal cross-trust attack paths.
```powershell
PS C:\htb> Find-ForeignGroup

GroupDomain             : INLANEFREIGHT.LOCAL
GroupName               : Administrators
MemberName              : S-1-5-21-888139820-103978830-333442103-1602

PS C:\htb> Convert-SidToName S-1-5-21-888139820-103978830-333442103-1602

FREIGHTLOGISTIC\harry.jones
```
So `harry.jones` from `FREIGHTLOGISTICS.LOCAL` is in the local Administrators group. If you compromise INLANEFREIGHT, you might find creds for this user in NTDS and pivot into the other domain.
You can also check for Kerberoastable accounts across trusts:
```powershell
PS C:\htb> Get-DomainUser -SPN -Domain freightlogistics.local | select samaccountname,memberof,serviceprincipalname | fl

samaccountname       : svc_azure
memberof             : CN=Account Operators,CN=Builtin,DC=freightlogistics,DC=local
serviceprincipalname : freightlogistics/azureconnect:443
```
---
## Password Set Times
This is one of those things that separates a good assessment from a great one. Analyzing when passwords were last set tells you a *lot* about what to try during password spraying.
Here's what to look for:
- **Several passwords set at the same time** — likely set by the Help Desk, probably all the same password. Pick a few of those accounts and try common patterns.
- **Old passwords (2+ years)** — probably weak. These are your first targets before doing a wide spray.
- **Admin user and admin account passwords set around the same time** — there's a good chance they reused the same password for both accounts.
> Organizations are way more likely to catch a spray across all accounts than a few targeted guesses at a small group. Be smart about it.
```powershell
# All password set times, sorted
PS C:\htb> Get-DomainUser -Properties samaccountname,pwdlastset,lastlogon -Domain InlaneFreight.local | select samaccountname, pwdlastset, lastlogon | Sort-Object -Property pwdlastset

# Only passwords older than 90 days
PS C:\htb> Get-DomainUser -Properties samaccountname,pwdlastset,lastlogon -Domain InlaneFreight.local | select samaccountname, pwdlastset, lastlogon | where { $_.pwdlastset -lt (Get-Date).addDays(-90) }
```
> **Blue team tip:** After any compromise or pentest, use the command above to verify all passwords have been rotated. You should never have passwords older than a year in your AD.
---
## Enumerating AD Groups
Once you've got the user picture, groups are next. Group membership is how privileges are assigned in AD, and nested groups or misconfigurations can give you paths you wouldn't expect.
```powershell
PS C:\htb> Get-DomainGroup -Properties Name

name
----
Administrators
Users
Backup Operators
Remote Desktop Users
Domain Admins
Enterprise Admins
Schema Admins
DnsAdmins
LAPS Admins
Security Operations
Exchange Trusted Subsystem
Exchange Windows Permissions
Protected Users
Help Desk
Network Team
...
```
Look at Exchange-related groups first — `Exchange Trusted Subsystem` and `Exchange Windows Permissions` often have WriteDacl on the domain object, which means DCSync. Groups like `Protected Users`, `LAPS Admins`, `Help Desk`, and `Security Operations` are all worth investigating for membership and permissions.
Check members of any interesting group with `Get-DomainGroupMember`:
```powershell
PS C:\htb> .\SharpView.exe Get-DomainGroupMember -Identity 'Help Desk'

GroupName                      : Help Desk
MemberDomain                   : INLANEFREIGHT.LOCAL
MemberName                     : harry.jones
MemberObjectClass              : user

GroupName                      : Help Desk
MemberDomain                   : INLANEFREIGHT.LOCAL
MemberName                     : amber.smith
MemberObjectClass              : user
```
### Protected Groups (AdminCount=1)
Groups with `AdminCount` set to 1 are "protected" — AD applies special SDProp protections to them. Enumerating these tells you which groups the domain considers privileged:
```powershell
PS C:\htb> .\SharpView.exe Get-DomainGroup -AdminCount

# filter string: (&(objectCategory=group)(admincount=1))

name                           : Administrators
name                           : Print Operators
name                           : Backup Operators
name                           : Replicator
name                           : Domain Controllers
name                           : Schema Admins
name                           : Enterprise Admins
name                           : Domain Admins
name                           : Server Operators
name                           : Account Operators
...
```
### Managed Security Groups
Managed security groups have delegated non-admins the right to add members. The `managedBy` attribute defines who can manage the group. This can be a sneaky lateral movement path — if you compromise the manager, you can add yourself to the group.
```powershell
PS C:\htb> Find-ManagedSecurityGroups | select GroupName

GroupName
---------
Security Operations
Organization Management
Recipient Management
Help Desk
...
```
Look at who manages the `Security Operations` group:
```powershell
PS C:\htb> Get-DomainManagedSecurityGroup

GroupName                : Security Operations
ManagerName              : joe.evans
ManagerType              : User
ManagerCanWrite          : UNKNOWN
```
Now confirm the ACLs — does `joe.evans` actually have write permissions?
```powershell
PS C:\htb> $sid = ConvertTo-SID joe.evans
PS C:\htb> Get-DomainObjectAcl -Identity 'Security Operations' | ?{ $_.SecurityIdentifier -eq $sid}

ObjectDN              : CN=Security Operations,CN=Users,DC=INLANEFREIGHT,DC=LOCAL
ActiveDirectoryRights : ListChildren, ReadProperty, GenericWrite
AceQualifier          : AccessAllowed
SecurityIdentifier    : S-1-5-21-2974783224-3764228556-2640795941-1238
```
Confirmed — `joe.evans` has **GenericWrite** on the group, which means they can modify membership. Compromise this user and you can add yourself to Security Operations.
### Local Groups
Don't forget local group enumeration. Checking who's a local admin on various boxes can reveal unexpected access:
```powershell
# List local groups on a host
PS C:\htb> Get-NetLocalGroup -ComputerName WS01 | select GroupName

# List local admin group members
PS C:\htb> .\SharpView.exe Get-NetLocalGroupMember -ComputerName WS01

ComputerName  : WS01
GroupName     : Administrators
MemberName    : WS01\Administrator
IsGroup       : False
IsDomain      : false

ComputerName  : WS01
GroupName     : Administrators
MemberName    : INLANEFREIGHT\harry.jones
IsGroup       : False
IsDomain      : true
```
You can also loop through all domain computers to check where a specific user is local admin:
```powershell
PS C:\htb> $sid = Convert-NameToSid harry.jones
PS C:\htb> $computers = Get-DomainComputer -Properties dnshostname | select -ExpandProperty dnshostname
PS C:\htb> foreach ($line in $computers) {Get-NetLocalGroupMember -ComputerName $line | ? {$_.SID -eq $sid}}

ComputerName : WS01.INLANEFREIGHT.LOCAL
GroupName    : Administrators
MemberName   : INLANEFREIGHT\harry.jones
SID          : S-1-5-21-2974783224-3764228556-2640795941-2040
IsGroup      : False
IsDomain     : True
```
### When Was a User Added to a Group?
PowerView can't pull this directly, but there's a separate module called `Get-ADGroupMemberDate` that can. Not critical for attacking, but it's gold for your report — defenders can use this date to search Event IDs 4728/4738 and figure out who added the user.
```powershell
# Load the module first, same way you load PowerView
PS C:\htb> Get-ADGroupMemberDate -Group "Help Desk" -DomainController DC01.INLANEFREIGHT.LOCAL

# Filter to a specific user
PS C:\htb> Get-ADGroupMemberDate -Group "Help Desk" -DomainController DC01.INLANEFREIGHT.LOCAL | ? { ($_.Username -match 'harry.jones') -And ($_.State -NotMatch 'ABSENT') }
```
---
## Enumerating AD Computers
Now let's look at the machines themselves. You need to know what's out there, what OS they're running, and which ones have interesting configurations.
```powershell
PS C:\htb> .\SharpView.exe Get-DomainComputer -Properties dnshostname,operatingsystem,lastlogontimestamp,useraccountcontrol

useraccountcontrol : SERVER_TRUST_ACCOUNT, TRUSTED_FOR_DELEGATION
lastlogontimestamp : 8/17/2020 6:43:25 AM
dnshostname        : DC01.INLANEFREIGHT.LOCAL
operatingsystem    : Windows Server 2016 Standard

useraccountcontrol : WORKSTATION_TRUST_ACCOUNT
dnshostname        : EXCHG01.INLANEFREIGHT.LOCAL
operatingsystem    : Windows Server 2016 Standard

useraccountcontrol : WORKSTATION_TRUST_ACCOUNT, TRUSTED_TO_AUTH_FOR_DELEGATION
dnshostname        : SQL01.INLANEFREIGHT.LOCAL
operatingsystem    : Windows Server 2016 Standard

useraccountcontrol : WORKSTATION_TRUST_ACCOUNT
dnshostname        : WS01.INLANEFREIGHT.LOCAL
operatingsystem    : Windows Server 2016 Standard

useraccountcontrol : ACCOUNTDISABLE, WORKSTATION_TRUST_ACCOUNT
dnshostname        : DC02.INLANEFREIGHT.LOCAL
```
Save to CSV for your records:
```powershell
PS C:\htb> Get-DomainComputer -Properties dnshostname,operatingsystem,lastlogontimestamp,useraccountcontrol | Export-Csv .\inlanefreight_computers.csv -NoTypeInformation
```
### Finding Exploitable Machines
The raw computer listing gives you three key fields to combine for targeting:
- **LastLogonTimeStamp** — If it's 90+ days old, the machine hasn't been on. It's missing OS patches and app patches. Old + active = easy target.
- **OperatingSystem** — Windows 7 still active? Try EternalBlue. Even if that doesn't work, older Windows boxes have way less logging and AV capability. Also note: only Windows 10 Enterprise comes with Credential Guard enabled by default. If admins are logging into a Win 10 Pro box, target that one.
- **WhenCreated** — Older machines tend to drift from the "standard build." They might have weaker local admin passwords, extra local admins, vulnerable software, more data.
### Unconstrained & Constrained Delegation
Computers configured for unconstrained delegation are high-value targets. The DC always has this set — that's normal. What you're looking for is *other* machines with it:
```powershell
PS C:\htb> .\SharpView.exe Get-DomainComputer -Unconstrained -Properties dnshostname,useraccountcontrol

# filter: (&(samAccountType=805306369)(userAccountControl:1.2.840.113556.1.4.803:=524288))

useraccountcontrol : SERVER_TRUST_ACCOUNT, TRUSTED_FOR_DELEGATION
dnshostname        : DC01.INLANEFREIGHT.LOCAL
```
And constrained delegation — `SQL01` here has `TRUSTED_TO_AUTH_FOR_DELEGATION`, which means it's configured for protocol transition (S4U2Self + S4U2Proxy):
```powershell
PS C:\htb> Get-DomainComputer -TrustedToAuth | select -Property dnshostname,useraccountcontrol

dnshostname                    useraccountcontrol
-----------                    ------------------
SQL01.INLANEFREIGHT.LOCAL      WORKSTATION_TRUST_ACCOUNT, TRUSTED_TO_AUTH_FOR_DELEGATION
```
---
## Enumerating Domain ACLs
ACLs are often the most overlooked area of AD security, and honestly, they're where some of the juiciest attack paths hide. Every AD object has an ACL made up of individual Access Control Entries (ACEs). Each ACE references a security principal and defines what rights that principal has.
![Windows security properties dialog showing permission entries for an AD object](../images/m03_000.png)
The same ACL data PowerView parses, as Windows renders it in the object security dialog
Two types of ACLs:
| ACL Type | Description |
| --- | --- |
| **Discretionary ACL (DACL)** | Defines which security principals are granted or denied access to an object |
| **System ACL (SACL)** | Allows admins to log access attempts to secured objects |
ACL misconfigurations let you chain object-to-object control — these are the "derivative admin" paths that BloodHound is so good at finding. Attack chains typically involve:
- "Unprivileged" users (shadow admins) with admin access on member servers or workstations
- Privileged users who have sessions on those compromised boxes
- Object-to-object rights: force password change, add group member, change owner, write ACE, full control
### ACL Abuse Vectors
Here are the specific AD object security permissions that matter (supported by BloodHound and abusable with PowerView/SharpView):
| ACE Right | Abused With |
| --- | --- |
| `ForceChangePassword` | `Set-DomainUserPassword` |
| `Add Members` | `Add-DomainGroupMember` |
| `GenericAll` | `Set-DomainUserPassword` or `Add-DomainGroupMember` |
| `GenericWrite` | `Set-DomainObject` |
| `WriteOwner` | `Set-DomainObjectOwner` |
| `WriteDACL` | `Add-DomainObjectACL` |
| `AllExtendedRights` | `Set-DomainUserPassword` or `Add-DomainGroupMember` |
### Enumerating ACLs with Built-In Cmdlets
You can use the built-in `Get-ADUser` cmdlet to check ACLs, though it's more verbose than PowerView's approach:
```powershell
# Check what cliff.moore can do to daniel.carter
PS C:\htb> (Get-ACL "AD:$((Get-ADUser daniel.carter).distinguishedname)").access | ? {$_.IdentityReference -eq "INLANEFREIGHT\cliff.moore"}

ActiveDirectoryRights : ReadProperty, WriteProperty, GenericExecute
IdentityReference     : INLANEFREIGHT\cliff.moore
AccessControlType     : Allow

ActiveDirectoryRights : ExtendedRight
ObjectType            : ab721a53-1e2f-11d0-9819-00aa0040529b
IdentityReference     : INLANEFREIGHT\cliff.moore
AccessControlType     : Allow
```
Find everyone with WriteProperty or GenericAll over a specific user:
```powershell
PS C:\htb> (Get-ACL "AD:$((Get-ADUser daniel.carter).distinguishedname)").access | ? {$_.ActiveDirectoryRights -match "WriteProperty" -or $_.ActiveDirectoryRights -match "GenericAll"} | Select IdentityReference,ActiveDirectoryRights -Unique | ft -W

IdentityReference                   ActiveDirectoryRights
-----------------                   ---------------------
BUILTIN\Administrators              CreateChild, DeleteChild, Self,
                                    WriteProperty, ExtendedRight, ...
INLANEFREIGHT\Domain Admins         CreateChild, DeleteChild, Self, ...
INLANEFREIGHT\cliff.moore           ReadProperty, WriteProperty,
                                    GenericExecute
INLANEFREIGHT\Organization Mgmt     WriteProperty
INLANEFREIGHT\Exchange Servers      WriteProperty
```
### Enumerating ACLs with PowerView / SharpView
PowerView makes ACL enumeration way faster. `Get-DomainObjectAcl` with `-ResolveGUIDs` gives you human-readable results:
```powershell
PS C:\htb> Get-DomainObjectAcl -Identity harry.jones -Domain inlanefreight.local -ResolveGUIDs

AceQualifier           : AccessAllowed
ObjectDN               : CN=Harry Jones,OU=Network Ops,...
ActiveDirectoryRights  : CreateChild, DeleteChild, ListChildren
ObjectAceType          : ms-Exch-Active-Sync-Devices
SecurityIdentifier     : S-1-5-21-...-2615
...
```
The real power move is `Find-InterestingDomainAcl` — it searches the whole domain for objects with modification rights granted to non-built-in principals. This produces a LOT of output, so either filter it or save it for offline review:
```powershell
PS C:\htb> Find-InterestingDomainAcl -Domain inlanefreight.local -ResolveGUIDs

ObjectDN                : DC=INLANEFREIGHT,DC=LOCAL
ActiveDirectoryRights   : ExtendedRight
ObjectAceType           : User-Change-Password
IdentityReferenceName   : Exchange Windows Permissions

ObjectDN                : DC=INLANEFREIGHT,DC=LOCAL
ActiveDirectoryRights   : ExtendedRight
ObjectAceType           : User-Force-Change-Password
IdentityReferenceName   : Exchange Windows Permissions
...
```
Don't forget file share ACLs — check what permissions are set on interesting shares:
```powershell
PS C:\htb> Get-NetShare -ComputerName SQL01

Name             Type       Remark        ComputerName
----             ----       ------        ------------
ADMIN$     2147483648       Remote Admin  SQL01
C$         2147483648       Default share SQL01
DB_backups          0                     SQL01
IPC$       2147483651       Remote IPC    SQL01

PS C:\htb> Get-PathAcl "\\SQL01\DB_backups"

Path              : \\SQL01\DB_backups
FileSystemRights  : GenericAll
IdentityReference : Creator Owner
AccessControlType : Allow

Path              : \\SQL01\DB_backups
FileSystemRights  : AppendData/AddSubdirectory
IdentityReference : BUILTIN\Users
AccessControlType : Allow
```
> `BUILTIN\Users` has AppendData and WriteData on the DB_backups share. That's... not great from a security perspective.
### DCSync Rights
A DCSync attack needs a user with these three rights on the domain object:
- **Replicating Directory Changes** (DS-Replication-Get-Changes)
- **Replicating Directory Changes All** (DS-Replication-Get-Changes-All)
- **Replicating Directory Changes In Filtered Set** (DS-Replication-Get-Changes-In-Filtered-Set)
Search for all principals with these rights:
```powershell
PS C:\htb> $dcsync = Get-ObjectACL "DC=inlanefreight,DC=local" -ResolveGUIDs | ? { ($_.ActiveDirectoryRights -match 'GenericAll') -or ($_.ObjectAceType -match 'Replication-Get')} | Select-Object -ExpandProperty SecurityIdentifier | Select -ExpandProperty value

PS C:\htb> Convert-SidToName $dcsync

INLANEFREIGHT\frederick.walton
INLANEFREIGHT\Enterprise Read-only Domain Controllers
INLANEFREIGHT\Domain Controllers
INLANEFREIGHT\Organization Management
INLANEFREIGHT\Exchange Trusted Subsystem
BUILTIN\Administrators
Enterprise Domain Controllers
INLANEFREIGHT\Enterprise Admins
Local System
```
Domain Controllers, Enterprise Admins, Administrators — all expected. `frederick.walton` is the outlier. A regular user with DCSync rights means compromising that single account lets you dump every hash in the domain without even touching a domain controller.
### Leveraging ACLs in Practice
Here's a quick reference for what you can do with each ACL right:
- **GenericWrite over a user** — Set a fake SPN for targeted Kerberoasting, or modify `userAccountControl` to disable pre-auth for targeted ASREPRoasting. Way less destructive than changing a password.
- **GenericAll over a user** — Same as above, plus you can force-change their password (but coordinate with the client first — this is disruptive).
- **GenericAll/GenericWrite over a computer** — Kerberos Resource-based Constrained Delegation (RBCD) attack.
- **WriteDACL over the domain object** — Grant yourself DCSync rights and dump every hash. Members of `Exchange Trusted Subsystem` often have this.
- **WriteProperty over a GPO** — Use SharpGPOAbuse to add local admin, assign privileges like SeDebugPrivilege, create scheduled tasks, etc.
> If you do something destructive like changing a password and then compromise the domain, you can DCSync the account's password history and use `LSADUMP::ChangeNTLM` or `LSADUMP::SetNTLM` in Mimikatz to reset it back to the original. Always note any changes in your report.
---
## Enumerating Group Policy Objects (GPOs)
GPOs are how admins centrally manage settings across the domain — password policies, software deployment, USB restrictions, screen lock timeouts, AppLocker rules, all that stuff. From an attacker's perspective, GPOs matter for two reasons:
- They tell you what security controls are in place (and potentially where gaps exist)
- A misconfigured GPO can be directly abused for lateral movement, privilege escalation, or persistence
### GPO Abuse Options
If you get write access to a GPO (through misconfigured permissions), tools like **SharpGPOAbuse** can do things like:
- `--AddUserRights` — Give a user extra privileges (SeDebugPrivilege, SeTakeOwnershipPrivilege, etc.)
- `--AddLocalAdmin` — Add a user as local admin on machines where the GPO applies
- Create immediate scheduled tasks
- Install malware domain-wide
- Modify startup scripts for persistence
### Gathering GPO Data
Start with a listing of all GPOs. The names alone give you a security roadmap:
```powershell
PS C:\htb> Get-DomainGPO | select displayname

displayname
-----------
Default Domain Policy
Default Domain Controllers Policy
LAPS Install
LAPS
Disable LM Hash
Disable CMD.exe
Disallow removable media
Prevent software installs
Disable guest account
Disable SMBv1
Map home drive
Disable Forced Restarts
Screensaver
Applocker
Fine-grained password policy
Restrict Control Panel
Audit Policy
PowerShell logging
Disable Defender
```
This tells you: LAPS is deployed, AppLocker's in use, PowerShell logging is on, cmd.exe is disabled on workstations, SMBv1 is disabled. Now check which GPOs apply to specific computers to find gaps:
```powershell
PS C:\htb> Get-DomainGPO -ComputerName WS01 | select displayname

displayname
-----------
LAPS
Restrict Control Panel
Applocker
Disable Forced Restarts
Prevent software installs
Disable CMD.exe
Disable LM Hash
Disable Defender
PowerShell logging
Audit Policy
Fine-grained password policy
Screensaver
Map home drive
Disable SMBv1
Disable guest account
Default Domain Policy
```
### Using gpresult (Built-In Alternative)
If you don't have PowerView available, `gpresult` is built into Windows and gives you GPO info:
```cmd
C:\> gpresult /r /user:harry.jones
C:\> gpresult /r /S WS01
C:\> gpresult /h gpo_report.html
```
The `/h` flag outputs a nice HTML report you can review offline.
### GPO Permissions
This is where it gets interesting. Check if the Domain Users group (or any other low-privilege group) has write access to any GPOs:
```powershell
# S-1-5-...-513 is Domain Users
PS C:\htb> Get-DomainGPO | Get-ObjectAcl | ? {$_.SecurityIdentifier -eq 'S-1-5-21-2974783224-3764228556-2640795941-513'}

ObjectDN              : CN={831DE3ED-40B1-4703-ABA7-8EA13B2EB118},...
ActiveDirectoryRights : CreateChild, DeleteChild, ReadProperty,
                        WriteProperty, GenericExecute
SecurityIdentifier    : S-1-5-21-...-513
AceQualifier          : AccessAllowed
```
Domain Users has full write access to a GPO. Let's find out which one:
```powershell
PS C:\htb> Get-GPO -Guid 831DE3ED-40B1-4703-ABA7-8EA13B2EB118

DisplayName      : Screensaver
DomainName       : INLANEFREIGHT.LOCAL
Owner            : INLANEFREIGHT\Domain Admins
GpoStatus        : AllSettingsEnabled
```
The **Screensaver** GPO is writable by all Domain Users. Depending on what OUs this GPO is linked to, you could use SharpGPOAbuse with `--AddLocalAdmin` or `--AddUserRights` to escalate privileges on any machine it applies to.
### Hidden GPO Code Execution Paths
GPO isn't the only way admins push configs — plenty of shops use SCCM, PDQ, Ansible, NinjaRMM, etc. But admins also do one-off things through GPO when they need a quick solution, and those one-off configs tend to stick around with bad permissions.
Here are the code execution paths you should look for in GPOs:
- **Registry Autoruns** — adds entries that run on login/startup
- **Software Installation** — installs an MSI from a share
- **Startup/Shutdown Scripts** — runs BAT, VBS, or PowerShell scripts for machine or user
- **Desktop Shortcuts** — creates shortcuts pointing to files on shares
- **Scheduled Tasks** — creates tasks that run periodically or at login
> The key thing: if any of these paths reference a file on a share, check the share permissions. Your tools usually only check if the GPO itself is writable, not if the scripts/executables it references are writable. I've found inventory-collection scripts running from shares writable by Domain Users or Domain Computers more than once — instant code execution across every machine the GPO targets.
---
## Enumerating AD Trusts
Trusts create links between the authentication systems of two domains or forests. They let users access resources (or administer) across domain boundaries. Getting the trust picture right is critical for planning cross-domain attacks.
### Trust Properties
- **Transitive** — trust extends to objects the child domain trusts
- **Non-transitive** — only the child domain itself is trusted
- **One-way** — users in the *trusted* domain can access resources in the *trusting* domain (direction of trust is opposite to direction of access)
- **Two-way (bidirectional)** — users from both domains can access resources in either
### Trust Types
| Trust Type | Description |
| --- | --- |
| **Parent-child** | Domains within the same forest. Child has a two-way transitive trust with the parent. |
| **Cross-link** | Trust between child domains to speed up authentication. |
| **External** | Non-transitive trust between two separate domains in separate forests not already joined by a forest trust. Uses SID filtering. |
| **Tree-root** | Two-way transitive trust between a forest root domain and a new tree root domain. |
| **Forest** | Transitive trust between two forest root domains. |
### Enumerating Trust Relationships
Start with `Get-DomainTrust` for your current domain:
```powershell
PS C:\htb> Get-DomainTrust

SourceName      : INLANEFREIGHT.LOCAL
TargetName      : LOGISTICS.INLANEFREIGHT.LOCAL
TrustType       : WINDOWS_ACTIVE_DIRECTORY
TrustAttributes : WITHIN_FOREST
TrustDirection  : Bidirectional

SourceName      : INLANEFREIGHT.LOCAL
TargetName      : freightlogistics.local
TrustType       : WINDOWS_ACTIVE_DIRECTORY
TrustAttributes : FOREST_TRANSITIVE
TrustDirection  : Bidirectional
```
Then use `Get-DomainTrustMapping` to recursively enumerate trusts across all reachable domains:
```powershell
PS C:\htb> Get-DomainTrustMapping

SourceName      : INLANEFREIGHT.LOCAL
TargetName      : LOGISTICS.INLANEFREIGHT.LOCAL
TrustAttributes : WITHIN_FOREST
TrustDirection  : Bidirectional

SourceName      : INLANEFREIGHT.LOCAL
TargetName      : freightlogistics.local
TrustAttributes : FOREST_TRANSITIVE
TrustDirection  : Bidirectional

SourceName      : freightlogistics.local
TargetName      : INLANEFREIGHT.LOCAL
TrustAttributes : FOREST_TRANSITIVE
TrustDirection  : Bidirectional

SourceName      : LOGISTICS.INLANEFREIGHT.LOCAL
TargetName      : INLANEFREIGHT.LOCAL
TrustAttributes : WITHIN_FOREST
TrustDirection  : Bidirectional
```
### Attacking Trusts
Organizations set up trusts for lots of reasons — regional management (`FLORIDA.INLANEFREIGHT.LOCAL`), M&A (quick integration of acquired company), separating dev/test/prod environments. The problem is they're often set up for convenience and never reviewed for security implications.
Depending on the trust type, you've got several attack options:
- **Parent-child trust (WITHIN_FOREST)** — Kerberoasting and ASREPRoasting work across the trust in both directions. If you compromise the child domain, you can use the **ExtraSids** attack to compromise the parent.
- **Forest trust (FOREST_TRANSITIVE)** — Kerberoasting, ASREPRoasting, and potentially SID History abuse across the trust.
- **External trust** — More limited due to SID filtering, but password reuse and foreign group membership can still give you a path in.
> M&A trusts are some of the juiciest targets. The acquired company may not have had regular security assessments, could have legacy hosts, different security controls, weaker passwords — and now they're bidirectionally trusted with the production environment.
### SID History Abuse
The `sidHistory` attribute is designed for migration scenarios — when a user moves between domains, their old SID gets added to sidHistory so they can still access resources in the original domain. But it can be weaponized.
Here's why it matters:
- In a **parent-child trust**, `sidHistory` is respected because there's no SID Filtering within a forest. If you set a user's sidHistory to the Enterprise Admins SID (which only exists in the forest root), that user is treated as an Enterprise Admin everywhere in the forest.
- In a **forest trust**, it depends on whether SID Filtering is enabled. If it's not, you can inject a SID from the partner forest and get admin access across the trust.
- Mimikatz can perform SID History injection — adding a Domain Admin SID to any account you control. Once you log in with that account, the DA SID is added to your token.
Another common approach: **password reuse** across trusts. If you find `BSIMMONS_ADM` in both forests, there's a solid chance the admin used the same password. Also check for foreign users/group members — accounts in Forest A that are members of groups in Forest B.
