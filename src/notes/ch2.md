# Active Directory LDAP
## Active Directory — Quick Recap
AD is a directory service for Windows environments — centralized management of users, computers, groups, network devices, file shares, GPOs, trusts, the whole deal. It shipped with Windows Server 2000 and it's been under increasing attack ever since. Designed to be backward-compatible, which means a lot of features aren't "secure by default" and misconfigurations are everywhere.
Here's the thing that makes AD so interesting from an attacker's perspective: it's basically a giant database that **any authenticated domain user can read**. Even a basic account with zero extra privileges can enumerate most of the objects in the directory. That includes:
- Domain computers, users, and group info
- Default domain policy and password policy
- Domain functional levels
- GPOs and Kerberos delegation settings
- Domain trusts and ACLs
All that data paints a clear picture of the security posture. And a lot of attacks don't even need you to find a vuln — they just abuse misconfigurations: Kerberoasting, ASREPRoasting, NTLM relay, password spraying, network poisoning, delegation abuse, trust abuse, credential theft, object control. The list goes on.
### AD Structure
AD's arranged as a hierarchical tree. **Forest** sits at the top — that's the security boundary. A forest contains one or more **domains**, and domains can have nested **child/sub-domains**. Inside each domain you've got **Organizational Units** (OUs) that group objects together, which is how GPOs get applied to specific sets of users or computers.
![Two forests, one with a parent and child domain, each containing organizational units](../images/m02_000.png)
Forest, domain and OU structure — Forest A holds a parent and child domain, Forest B a single domain
![Active Directory Users and Computers showing the OU tree for INLANEFREIGHT.LOCAL](../images/m02_001.png)
The same structure in ADUC — OUs nested under the domain root
You can visualize all of this by opening **Active Directory Users and Computers** on a DC. You'll see OUs like Admin, Employees, Servers, Workstations — many with sub-OUs nested inside them. Understanding this hierarchy matters because it tells you where to look and how policies flow down.
## Rights & Privileges — Dangerous Groups
AD has a bunch of built-in groups that grant seriously powerful rights. During an assessment, always check who's in these — it's not unusual to find regular users dumped into groups they shouldn't be in.
| Group | Why it's dangerous |
| --- | --- |
| **Default Administrators** | DA and EA "super" groups. Full control over everything. |
| **Server Operators** | Can modify services, access SMB shares, and backup files. |
| **Backup Operators** | Can log onto DCs locally, make shadow copies of SAM/NTDS, read the registry remotely, and access the DC filesystem via SMB. Treat these as DAs. |
| **Print Operators** | Can log onto DCs locally and trick Windows into loading a malicious driver. |
| **Hyper-V Administrators** | If virtual DCs exist, these are effectively DAs. |
| **Account Operators** | Can modify non-protected accounts and groups in the domain. |
| **Remote Desktop Users** | Often granted RDS login rights — lateral movement via RDP. |
| **Remote Management Users** | Can log onto DCs with PSRemoting. Sometimes added to local remote management groups on non-DCs too. |
| **Group Policy Creator Owners** | Can create new GPOs but need delegation to actually link them to an OU. |
| **Schema Admins** | Can modify the AD schema — and backdoor any future Group/GPO by tampering with default object ACLs. |
| **DNS Admins** | Can load a DLL on a DC but can't restart DNS directly. Load a malicious DLL and wait for a reboot (persistence), or just create a WPAD record. |
### User Rights — whoami /priv
The rights you see depend on whether you're in an elevated session or not. A DA running a non-elevated console won't see half their privileges — they only show up in an elevated PowerShell/cmd. The key privileges to look for:
- **SeDebugPrivilege** — debug any process. Huge for credential dumping.
- **SeImpersonatePrivilege** — impersonate tokens. Potato attacks live here.
- **SeBackupPrivilege** — read any file regardless of ACLs. Shadow copy the NTDS.dit.
- **SeRestorePrivilege** — write any file. Can overwrite system binaries.
- **SeTakeOwnershipPrivilege** — take ownership of any object.
- **SeEnableDelegationPrivilege** — configure delegation on accounts.
```powershell
# Check your current privileges
whoami /priv

# Compare: a standard domain user will only see:
# SeChangeNotifyPrivilege       Bypass traverse checking       Enabled
# SeIncreaseWorkingSetPrivilege Increase a process working set Disabled
```
> Backup Operators have `SeShutdownPrivilege` — they can shut down a Domain Controller if they log on locally. Check who's in this group, because a compromised Backup Operator can cause a full domain-wide service disruption.
## RSAT — Remote Server Administration Tools
RSAT's been around since Windows 2000. It lets you remotely manage AD, DNS, DHCP, and a bunch of other server roles from a workstation. Only installs on Professional or Enterprise editions though.
For us, the most important piece is the **PowerShell Active Directory module** — all those `Get-ADUser`, `Get-ADGroup`, `Get-ADComputer` cmdlets come from RSAT. But it also gives you the GUI snap-ins: AD Users and Computers, ADSI Edit, AD Sites and Services, etc.
```powershell
# Check which RSAT tools are installed
Get-WindowsCapability -Name RSAT* -Online | Select-Object -Property Name, State

# Install everything
Get-WindowsCapability -Name RSAT* -Online | Add-WindowsCapability -Online

# Or install just the AD tools
Add-WindowsCapability -Name Rsat.ActiveDirectory.DS-LDS.Tools~~~~0.0.1.0 -Online
```
Once installed, all the tools show up under **Administrative Tools** in Control Panel.
## Domain Context for Enumeration
A lot of AD tools don't take credential parameters — they just pull from your current context. So if you've compromised a user but you're running as someone else, you need to switch context first. A few ways to do that:
```powershell
# runas — spawns a new process in the target user's context
# /netonly means it only uses these creds for network resources
runas /netonly /user:<DOMAIN>\<USERNAME> powershell

# Rubeus — request a TGT using an NTLM hash
rubeus.exe asktgt /user:<USERNAME> /domain:<DOMAIN> /dc:<DC_IP> /rc4:<NTLM_HASH>

# Mimikatz — pass-the-hash to spawn a new process
mimikatz.exe sekurlsa::pth /domain:<DOMAIN> /user:<USERNAME> /rc4:<NTLM_HASH>

# MMC from a non-domain-joined host
runas /netonly /user:<DOMAIN>\<USERNAME> mmc
```
The MMC trick is really handy during internal assessments. You launch MMC with `runas`, add the RSAT snap-ins, and then change the domain to your target. You'll get an error about the domain not being contactable — just right-click the snap-in, hit **Change Domain**, and type the target domain name. Works like a charm from a non-domain-joined Windows VM.
## NT AUTHORITY\SYSTEM
SYSTEM is the highest-privilege local account on a Windows box. On a **domain-joined host**, SYSTEM can enumerate Active Directory by impersonating the machine's computer account — which is basically just a special user account. So if you land SYSTEM but don't find any useful creds in memory, don't panic. You've still got a lot you can do.
The only real limitation: you can't do cross-trust Kerberos attacks (like Kerberoasting across a forest trust). Everything else is fair game.
Ways to get SYSTEM:
- Remote exploits — EternalBlue, BlueKeep
- `SeImpersonate` abuse — Juicy Potato (older systems), PrintSpoofer (Win10/Server 2019)
- Local privesc flaws — Task Scheduler 0-day, etc.
- `PsExec -s` if you've got local admin
What SYSTEM on a domain-joined box gets you:
- Full AD enumeration with BloodHound, PowerView, SharpView
- Kerberoasting and ASREPRoasting
- Run Inveigh to capture Net-NTLMv2 hashes
- Token impersonation of logged-on domain users
- ACL-based attacks
## LDAP Overview
LDAP (Lightweight Directory Access Protocol) is how applications talk to directory services. AD uses LDAP as its primary query protocol — it's the language that lets systems on the network "speak" to AD. Runs on port **389** (LDAP) and **636** (LDAPS / encrypted).
![Client application queries an API gateway which queries Active Directory over LDAP](../images/m02_007.png)
LDAP is the protocol applications use to query the directory — AD is the directory service behind it
Good analogy from the module: **Apache is to HTTP as Active Directory is to LDAP**. AD is the directory server, LDAP is the protocol it speaks.
One thing to know — you might occasionally hit an environment that uses LDAP but *doesn't* run AD. They're probably using OpenLDAP or something similar. Rare but it happens.
### LDAP Authentication
An LDAP session starts with a "BIND" operation to set the auth state. Two types:
- **Simple Authentication** — covers anonymous bind (no creds), unauthenticated bind, and username/password bind. Straightforward but cleartext by default.
- **SASL Authentication** (Simple Authentication and Security Layer) — uses another auth service like Kerberos to bind. More secure because it separates the auth mechanism from the protocol.
> LDAP messages are sent in **cleartext** by default. Anyone sniffing the wire can see your queries and potentially your credentials. Always push for TLS/LDAPS in production.
### Basic LDAP Queries
LDAP queries let you ask the directory service for specific objects. Here are the building blocks:
- `(objectCategory=computer)` — all workstations
- `(&(objectCategory=Computer)(userAccountControl:1.2.840.113556.1.4.803:=8192))` — domain controllers only
- `(&(objectCategory=person)(objectClass=user))` — all users
- `(objectClass=group)` — all groups
```powershell
# Find all AD groups
Get-ADObject -LDAPFilter '(objectClass=group)' | select name

# Find all disabled user accounts
Get-ADObject -LDAPFilter '(&(objectCategory=person)(objectClass=user)(userAccountControl:1.2.840.113556.1.4.803:=2))' -Properties * | select samaccountname,useraccountcontrol
```

## Active Directory Search Filters
The AD PowerShell module cmdlets support a `-Filter` parameter that uses PowerShell's native filter syntax. This is different from LDAP search filters (covered next section) — the syntax here is more "PowerShell-y" with operators like `-eq`, `-like`, `-and`.
Understanding both is worth the effort. When you're working with PowerView or building custom queries and your fancy tools aren't available, knowing how to filter properly is the difference between drowning in output and actually finding what you need.
### Filter Operators
| Filter | Meaning |
| --- | --- |
| `-eq` | Equal to |
| `-ne` | Not equal to |
| `-lt` | Less than |
| `-le` | Less than or equal to |
| `-gt` | Greater than |
| `-ge` | Greater than or equal to |
| `-like` | Wildcard match |
| `-notlike` | Negated wildcard match |
| `-approx` | Approximately equal to |
| `-band` | Bitwise AND |
| `-bor` | Bitwise OR |
| `-and` | Boolean AND |
| `-or` | Boolean OR |
| `-not` | Boolean NOT |
| `-recursivematch` | Recursive match |
Filters can be wrapped in curly braces, single quotes, or double quotes — all three work. The property value inside can use single or double quotes too. Asterisk (`*`) is your wildcard.
### Filter Examples
```powershell
# Search for a user by name — all three syntaxes are valid
Get-ADUser -Filter "name -eq 'sally jones'"
Get-ADUser -Filter {name -eq 'sally jones'}
Get-ADUser -Filter 'name -eq "sally jones"'

# Wildcard — find all users whose name starts with "joe"
Get-ADUser -Filter {name -like "joe*"}

# Find SQL servers — always a juicy target on internals
Get-ADComputer -Filter "DNSHostName -like 'SQL*'"

# Find administrative groups (protected by AdminSDHolder)
Get-ADGroup -Filter "adminCount -eq 1" | select Name

# Admin users that are ASREPRoastable — combining two conditions
Get-ADUser -Filter {adminCount -eq '1' -and DoesNotRequirePreAuth -eq 'True'}

# Admin users with SPNs set (Kerberoastable) — filter + pipe + where
Get-ADUser -Filter "adminCount -eq '1'" -Properties * | where servicePrincipalName -ne $null | select SamAccountName,MemberOf,ServicePrincipalName | fl
```
That last one is a pattern you'll use a lot — filter first, then pipe to `where` for additional conditions, then `select` just the properties you care about. Could also do it with Rubeus or PowerView in two seconds, but knowing the manual way matters when those tools aren't on the box.
#### Filtering Non-AD Objects
The `-Filter` parameter also works with WMI/CIM for host enumeration:
```powershell
# Find installed software that ISN'T Microsoft — useful for local privesc recon
get-ciminstance win32_product -Filter "NOT Vendor like '%Microsoft%'" | fl
```

## LDAP Search Filters
Now we're getting into actual LDAP filter syntax — this is what you pass to the `-LDAPFilter` parameter and what tools like `ldapsearch` use natively. The syntax follows **Polish notation**: operators come *before* the operands (prefix notation). Feels weird at first but you get used to it.
#### Logical Operators
- **AND**: `(&(..C1..)(..C2..))` — both must be true
- **OR**: `(|(..C1..)(..C2..))` — either can be true
- **NOT**: `(!(..C1..))` — negation
You can nest these too. Something like `(|(&(..C1..)(..C2..))(&(..C3..)(..C4..)))` translates to **"(C1 AND C2) OR (C3 AND C4)"**. The parentheses look gnarly but they make sense once you read them inside-out.
### Search Criteria Rules
| Criteria | Rule | Example |
| --- | --- | --- |
| Equal to | `(attribute=value)` | `(&(objectclass=user)(displayName=Smith))` |
| Not equal to | `(!(attribute=value))` | `(!objectClass=group)` |
| Present | `(attribute=*)` | `(department=*)` |
| Not present | `(!(attribute=*))` | `(!homeDirectory=*)` |
| Greater than | `(attribute>=value)` | `(maxStorage=100000)` |
| Less than | `(attribute<=value)` | (maxStorage |
| Approximate | `(attribute~=value)` | `(sAMAccountName~=Jason)` |
| Wildcards | `(attribute=*partial*)` | `(givenName=*Sam)` |
### OID Matching Rules
This is where LDAP filters get really powerful. OIDs let you do bitwise and recursive operations against AD attributes — especially `userAccountControl` flags.
| OID | String Identifier | What it does |
| --- | --- | --- |
| `1.2.840.113556.1.4.803` | LDAP_MATCHING_RULE_BIT_AND | All bits from the attribute must match the value. Bitwise AND. |
| `1.2.840.113556.1.4.804` | LDAP_MATCHING_RULE_BIT_OR | Any bit from the attribute matches. Bitwise OR. |
| `1.2.840.113556.1.4.1941` | LDAP_MATCHING_RULE_IN_CHAIN | Walks the ancestry chain all the way to root — recursive group membership lookups. Only works on DN-type attributes. |
The BIT_AND one (`803`) is the one you'll use most. It's how you check specific flags in the `userAccountControl` attribute. The IN_CHAIN one (`1941`) is gold for finding nested group memberships — something that's easy to miss during manual enumeration.
```powershell
# Find all disabled accounts (UAC bit 2 = ACCOUNTDISABLE)
Get-ADUser -LDAPFilter '(userAccountControl:1.2.840.113556.1.4.803:=2)' | select name

# Find ALL groups a user belongs to — including nested groups
# This is the LDAP_MATCHING_RULE_IN_CHAIN (1941) — walks the full ancestry
Get-ADGroup -LDAPFilter '(member:1.2.840.113556.1.4.1941:=<USER_DN>)' | select Name
```
### Practical LDAP Filter Examples
These are the ones you'll actually use during assessments. Password hunting in description fields is a classic quick win.
```powershell
# GOLD — find passwords in description fields
# You'd be surprised how often this works
Get-ADUser -Properties * -LDAPFilter '(&(objectCategory=user)(description=*))' | select samaccountname,description

# Find users trusted for delegation (UAC bit 524288 = TRUSTED_FOR_DELEGATION)
Get-ADUser -Properties * -LDAPFilter '(userAccountControl:1.2.840.113556.1.4.803:=524288)' | select Name,memberof,servicePrincipalName,TrustedForDelegation | fl

# Same but for computers
Get-ADComputer -Properties * -LDAPFilter '(userAccountControl:1.2.840.113556.1.4.803:=524288)' | select DistinguishedName,servicePrincipalName,TrustedForDelegation | fl

# Admin accounts with PASSWD_NOTREQD (can have blank passwords!)
Get-ADUser -Properties * -LDAPFilter '(&(objectCategory=person)(objectClass=user)(userAccountControl:1.2.840.113556.1.4.803:=32)(adminCount=1))' | select name,memberof
```
### Filter Types, Items & Escaped Characters
Four filter types you'll see:
| Operator | Meaning |
| --- | --- |
| `=` | Equal to |
| `~=` | Approximately equal to |
| `>=` | Greater than or equal to |
| `<=` | Less than or equal to |
And four item types: **Simple** (`=`), **Present** (`=*`), **Substring** (`=something*`), and **Extensible** (varies — the OID stuff above).
Characters that need escaping in LDAP filters:
| Character | Escaped As |
| --- | --- |
| `*` | `\2a` |
| `(` | `\28` |
| `)` | `\29` |
| `\` | `\5c` |
| NUL | `\00` |
## RecursiveMatch — Nested Group Membership
Standard group membership queries only show *direct* membership. A user might not be listed in Domain Admins directly, but they could be in a group that's nested inside Domain Admins — giving them the same effective rights. This is easy to miss during manual enumeration and it's one of the things BloodHound excels at visualizing.
You can find nested memberships two ways: the `-RecursiveMatch` filter parameter or the IN_CHAIN OID (`1.2.840.113556.1.4.1941`). Both walk the full ancestry chain.
```powershell
# RecursiveMatch — find ALL groups a user belongs to (direct + nested)
Get-ADGroup -Filter 'member -RecursiveMatch "<USER_DN>"' | select name

# Same thing using the LDAP IN_CHAIN OID
Get-ADGroup -LDAPFilter '(member:1.2.840.113556.1.4.1941:=<USER_DN>)' | select Name

# Check direct membership only (for comparison — won't show nested)
Get-ADUser -Identity <USERNAME> -Properties * | select memberof | ft -Wrap

# Check members of a specific group
Get-ADGroupMember -Identity "Security Operations"
```
If `Get-ADUser` shows a user in "Security Operations" and that group is itself inside "Domain Admins," the user is effectively a DA — but the `memberof` property won't show "Domain Admins." Only the recursive queries above will catch that.
### SearchBase & SearchScope
AD environments get big fast — thousands of objects in a mature domain. You don't want to pull everything every time. `SearchBase` and `SearchScope` let you narrow down where and how deep you're looking.
`SearchBase` takes a Distinguished Name and restricts the search to that OU. `SearchScope` controls how deep:
| Level | Name | What it does |
| --- | --- | --- |
| 0 | Base | Returns just the object itself (the OU). No children. |
| 1 | OneLevel | Objects directly inside the container — no sub-OUs. |
| 2 | SubTree | Everything recursively — the container and all child containers down the hierarchy. |
```powershell
# Count all users under an OU (SubTree is the default)
(Get-ADUser -SearchBase "OU=Employees,DC=<D1>,DC=<D2>" -Filter *).count

# Base scope — returns nothing for Get-ADUser (it's the OU object, not a user)
Get-ADUser -SearchBase "OU=Employees,DC=<D1>,DC=<D2>" -SearchScope Base -Filter *

# But works with Get-ADObject — returns the OU itself
Get-ADObject -SearchBase "OU=Employees,DC=<D1>,DC=<D2>" -SearchScope Base -Filter *

# OneLevel — only objects directly in this OU, not in sub-OUs
Get-ADUser -SearchBase "OU=Employees,DC=<D1>,DC=<D2>" -SearchScope OneLevel -Filter *

# SubTree — everything including nested OUs (default behavior)
Get-ADUser -SearchBase "OU=Employees,DC=<D1>,DC=<D2>" -SearchScope SubTree -Filter *
```
Use `SearchScope OneLevel` when you want to avoid noise from deeply nested sub-OUs. Use `SubTree` (the default) when you want the full picture. Scoping your searches properly makes a real difference in large environments — both for speed and for not drowning in output.
### UserAccountControl Flag Decoding
The `userAccountControl` attribute is a bitmask — a single integer that packs multiple flags together. When you see a value like `4260384`, it's the sum of individual flags. Here are the ones you'll care about most during assessments:
![Table of UserAccountControl flag names and their integer values](../images/m02_011.png)
UserAccountControl flag values — the ones in red are the ones worth hunting for
| Flag | Value | Meaning |
| --- | --- | --- |
| ACCOUNTDISABLE | 2 | Account is disabled |
| PASSWD_NOTREQD | 32 | No password required — can be blank |
| NORMAL_ACCOUNT | 512 | Standard user account |
| DONT_EXPIRE_PASSWORD | 65536 | Password never expires |
| TRUSTED_FOR_DELEGATION | 524288 | Unconstrained delegation |
| NOT_DELEGATED | 1048576 | Account can't be delegated |
| DONT_REQ_PREAUTH | 4194304 | No Kerberos pre-auth — ASREPRoastable |
Breaking that down: `4260384` = `32 + 512 + 65536 + 4194304` = PASSWD_NOTREQD + NORMAL_ACCOUNT + DONT_EXPIRE_PASSWORD + DONT_REQ_PREAUTH. No password required, pre-auth disabled, password never expires — this account is AS-REP Roastable and might not even have a password set.
```powershell
# PowerView makes UAC values human-readable
Import-Module .\PowerView.ps1
Get-DomainUser * -AdminCount | select samaccountname,useraccountcontrol
```

## Enumeration Using Built-In Tools
One of the themes of this module — and honestly something worth internalizing — is that tools sysadmins use daily (AD PS Module, DS Tools, WMI) are way less likely to get flagged by EDR or trigger alerts. They're already whitelisted in most environments. So knowing how to enumerate with built-in tools isn't just a nice-to-have; in mature environments, it might be your only option.
```powershell
# DS Tools — find users with non-expiring passwords
dsquery user "OU=Employees,DC=<D1>,DC=<D2>" -name * -scope subtree -limit 0 | dsget user -samid -pwdneverexpires | findstr /V no

# AD PowerShell Module — search a specific OU
Get-ADUser -Filter * -SearchBase 'OU=Admin,DC=<D1>,DC=<D2>'

# WMI — list all domain groups
Get-WmiObject -Class win32_group -Filter "Domain='<DOMAIN_NETBIOS>'" | Select Caption,Name

# ADSI — list all computers via DirectorySearcher
([adsisearcher]"(&(objectClass=Computer))").FindAll() | select Path
```
The ADSI searcher is particularly nice because it doesn't need any modules installed. It's just a .NET class that's always available in PowerShell. Ugly syntax but it works everywhere.
## LDAP Anonymous Bind
Anonymous LDAP binds let you pull information from the directory *without any credentials at all*. This happens when the LDAP server is configured to allow anonymous base binds — and it's more common than you'd think, especially on Linux hosts running OpenLDAP or Linux vCenter appliances.
When you find an anonymous bind, you can enumerate users, groups, computers, the password policy, description fields (passwords!), and enough info to mount password spraying or ASREPRoasting attacks. No creds needed.
#### Testing with Python
```python
from ldap3 import *
s = Server('<DC_IP>', get_info=ALL)
c = Connection(s, '', '')
c.bind()   # True = anonymous bind works
s.info     # Dumps naming contexts, domain/forest functional levels, etc.
```
#### Testing with ldapsearch
```bash
# Confirm anonymous bind and dump all objects
ldapsearch -H ldap://<DC_IP> -x -b "DC=<D1>,DC=<D2>"
```

## Windapsearch
Windapsearch is a Python tool for LDAP enumeration — both anonymous and authenticated. It's basically a friendlier wrapper around raw LDAP queries so you don't have to craft them yourself. Solid alternative to `ldapsearch` when you want quick results.
#### Anonymous Enumeration
```bash
# Confirm anonymous bind + check domain functional level
python3 windapsearch.py --dc-ip <DC_IP> -u "" --functionality

# Pull all domain users (great for building spray lists)
python3 windapsearch.py --dc-ip <DC_IP> -u "" -U

# Pull all domain computers
python3 windapsearch.py --dc-ip <DC_IP> -u "" -C
```
#### Credentialed Enumeration
```bash
# Enumerate Domain Admins
python3 windapsearch.py --dc-ip <DC_IP> -u <DOMAIN>\\<USERNAME> --da

# Find users with unconstrained delegation
python3 windapsearch.py --dc-ip <DC_IP> -d <DOMAIN> -u <DOMAIN>\\<USERNAME> --unconstrained-users

# Find computers with unconstrained delegation
python3 windapsearch.py --dc-ip <DC_IP> -d <DOMAIN> -u <DOMAIN>\\<USERNAME> --unconstrained-computers

# Pull GPO info
python3 windapsearch.py --dc-ip <DC_IP> -d <DOMAIN> -u <DOMAIN>\\<USERNAME> --gpos
```
You can also pull GPO info, user and computer attributes, and a bunch of other data. The `-h` flag shows all the options — there's a lot more than what's listed here.
## ldapsearch-ad.py
Similar to windapsearch but with some nice built-in query types — password policy dumps, Kerberoastable accounts, ASREPRoastable users, admin enumeration. It needs valid creds for most of the good stuff, but the `info` request works anonymously.
```bash
# Pull domain info (anonymous — confirm NULL bind)
python3 ldapsearch-ad.py -l <DC_IP> -t info

# Get the password policy — always do this before spraying
python3 ldapsearch-ad.py -l <DC_IP> -d <DOMAIN> -u <USERNAME> -p <PASSWORD> -t pass-pols

# Find Kerberoastable accounts (users with SPNs)
python3 ldapsearch-ad.py -l <DC_IP> -d <DOMAIN> -u <USERNAME> -p <PASSWORD> -t kerberoast | grep servicePrincipalName:

# Find ASREPRoastable accounts
python3 ldapsearch-ad.py -l <DC_IP> -d <DOMAIN> -u <USERNAME> -p <PASSWORD> -t asreproast

# Show admin accounts
python3 ldapsearch-ad.py -l <DC_IP> -d <DOMAIN> -u <USERNAME> -p <PASSWORD> -t show-admins

# Dump everything — all enumeration types at once
python3 ldapsearch-ad.py -l <DC_IP> -d <DOMAIN> -u <USERNAME> -p <PASSWORD> -t all
```
Between windapsearch and ldapsearch-ad.py, you can do a solid amount of AD enumeration entirely from a Linux attack box over LDAP. They're especially handy when SMB-based tools like CrackMapExec aren't an option or when you want to cross-reference results.
