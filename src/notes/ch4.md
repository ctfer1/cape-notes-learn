# Active Directory BloodHound
## What is BloodHound?
BloodHound maps out Active Directory relationships as a graph — users, groups, computers, ACLs, sessions — and then finds attack paths through that graph that you'd never spot by hand. It was created by **@_wald0**, **@CptJesus**, and **@harmj0y**, and it changed AD pentesting overnight when it dropped. Before BloodHound, finding a path from a low-priv user to Domain Admin meant hours of manual PowerView queries and spreadsheet-wrangling. Now the tool does it in seconds.
It runs on a [**Neo4j**](https://neo4j.com/) graph database backend. You collect data with **SharpHound** (Windows) or [**BloodHound.py**](https://github.com/dirkjanm/BloodHound.py) (Linux), import the JSON/ZIP files into Neo4j, and then query the graph through BloodHound's GUI or directly through Cypher (Neo4j's query language).
Both red and blue teams get value out of this. Red team uses it to find the shortest path to DA. Blue team uses it to identify those same paths and close them before someone else finds them.
### Graph Theory — The 30-Second Version
Graphs are made of two things: **nodes** and **edges**. A node is an object (user, computer, group). An edge is a relationship between two nodes (MemberOf, AdminTo, HasSession). That's it.
![Simple graph: node A connected to node B by an edge](../images/m4_img_009.png)
  The simplest possible graph — two nodes connected by one directed edge
In a directed graph, edges have a direction. A → B doesn't mean B → A. This matters because "User X is MemberOf Group Y" is a one-way relationship. BloodHound uses directed graphs exclusively.
![Graph with multiple nodes A through H connected by directed edges](../images/m4_img_011.png)
  A more realistic graph — multiple nodes with directed edges showing relationships
When BloodHound maps an AD environment, users become nodes, groups become nodes, computers become nodes, and every permission/membership/session between them becomes an edge. The result is a graph where you can visually trace paths from any compromised object to any target.
### Cypher & Neo4j
Neo4j is the graph database that stores all the BloodHound data. **Cypher** is Neo4j's query language — think of it like SQL but for graphs instead of tables. You don't need to know Cypher to use BloodHound's built-in queries, but writing your own Cypher queries is where the tool really opens up.
Neo4j exposes a browser interface at `http://localhost:7474/browser` where you can run raw Cypher queries against the same database BloodHound uses. Same data, different interface. Some queries that can't be visualized in BloodHound (like returning tabular data) work better in the Neo4j browser.
### BloodHound Enterprise
SpecterOps released **BloodHound Enterprise (BHE)** — the commercial version. It adds continuous data collection, attack path management, exposure metrics, and a bunch of dashboard/reporting features that the free CE (Community Edition) doesn't have. Everything in this module covers the free Community Edition. BHE is a paid product aimed at blue teams and security operations.
---
## Setup & Installation
### Windows
You need two things: **Neo4j** and **BloodHound**.
#### 1. Install Neo4j
Neo4j requires Java. Grab the JDK (OpenJDK or Oracle) — Neo4j 4.x needs Java 11, Neo4j 5.x needs Java 17. Then install Neo4j Community Edition. The Windows installer is easiest:
```powershell
# Install Neo4j as a Windows service
# Download from https://neo4j.com/download-center/
# Extract, then run:
cd C:\Tools\neo4j\bin
.\neo4j.bat install-service
.\neo4j.bat start
```
First login is at `http://localhost:7474`. Default creds are `neo4j`/`neo4j` — it'll force a password change. Pick something you'll remember because BloodHound needs these credentials too.
#### 2. Install BloodHound
Download the latest release from the [BloodHound GitHub releases page](https://github.com/BloodHoundAD/BloodHound/releases). Extract it, run `BloodHound.exe`, and log in with the Neo4j credentials you just set.
![BloodHound login screen showing Neo4j connection](../images/m4_img_023.png)
  BloodHound login — connects to Neo4j at bolt://localhost:7687
### Linux
Same two components. On Debian/Ubuntu:
```bash
# Install Java
sudo apt install openjdk-17-jdk

# Add Neo4j repository and install
wget -O - https://debian.neo4j.com/neotechnology.gpg.key | sudo apt-key add -
echo 'deb https://debian.neo4j.com stable latest' | sudo tee /etc/apt/sources.list.d/neo4j.list
sudo apt update && sudo apt install neo4j

# Start Neo4j
sudo systemctl start neo4j

# Download BloodHound from GitHub releases
# Extract and run
./BloodHound --no-sandbox
```
The `--no-sandbox` flag is needed when running as root (which you probably are on a pentest distro). First-time Neo4j setup is the same — `http://localhost:7474`, change the default password.
### macOS
```bash
# Homebrew handles everything
brew install openjdk
brew install neo4j

# Start Neo4j
neo4j start

# Download BloodHound from GitHub releases for macOS
# Extract the .app and run it
```
---
## SharpHound — Data Collection
BloodHound is only as good as the data you feed it. SharpHound is the official data collector for Windows environments. It queries LDAP, connects to hosts over RPC/SMB, and pulls session data, local group memberships, ACLs, GPO info — everything BloodHound needs to build the graph.
SharpHound comes as both an EXE (`SharpHound.exe`) and a PowerShell script (`SharpHound.ps1`). The EXE is a standalone .NET assembly. The PS1 is a reflective loader that loads the same assembly into memory — same functionality, different delivery method.
```powershell
# Basic collection — default method
.\SharpHound.exe --CollectionMethods Default

# PowerShell variant
Import-Module .\SharpHound.ps1
Invoke-BloodHound -CollectionMethod All
```
Output lands as a ZIP file containing JSON files — one per data type (users, groups, computers, domains, GPOs, OUs). Drop that ZIP into BloodHound's GUI and it'll import everything.
![SharpHound output ZIP contents showing JSON files](../images/m4_img_022.png)
  SharpHound output — each JSON file contains a different object type
### Collection Methods
This is where SharpHound gets interesting. You don't always want to collect everything — different collection methods touch different protocols and have different noise profiles.
![SharpHound collection methods cheat sheet showing all methods, protocols, and MITRE ATT&CK mappings](../images/m4_img_026.jpeg)
  SharpHound collection methods breakdown — what each method collects, which protocols it uses, and relevant ATT&CK IDs
| Method | What It Collects | Protocol | Notes |
| --- | --- | --- | --- |
| `Default` | Group, LocalAdmin, Session, Trusts, ACL, ObjectProps, SPNTargets, Container | LDAP + RPC/SMB | Good starting point for most engagements |
| `All` | Everything Default collects + GPOLocalGroup, LoggedOn, RDP, DCOM, PSRemote | LDAP + RPC/SMB | Noisier but more complete |
| `DCOnly` | Group, Trusts, ACL, ObjectProps, SPNTargets, Container, GPOLocalGroup | LDAP only | Only talks to DCs — stealthiest option |
| `ComputerOnly` | LocalAdmin, Session, RDP, DCOM, PSRemote, LoggedOn | RPC/SMB only | Host enumeration without LDAP |
| `Session` | Sessions only | RPC (NetSessionEnum) | Requires admin on targets for reliable results |
| `LoggedOn` | Logged-on users | RPC (NetWkstaUserEnum) | Requires admin on 2016+ / Win10 1607+ |
| `Group` | Group memberships | LDAP | Users, groups, computers in their groups |
| `LocalGroup` | Local group members | RPC/SMB | AdminTo, CanRDP, CanPSRemote, ExecuteDCOM edges |
| `GPOLocalGroup` | Same as LocalGroup but via GPO | LDAP (SYSVOL) | Parses SYSVOL and resolves SIDs — no host contact |
| `ACL` | All ACLs | LDAP | Collects every DACL on every object |
| `Trusts` | Domain trusts | LDAP | `--SearchForest` is deprecated |
| `Container` | GPOs and OU tree | LDAP | GpLink and Contains edges |
| `ObjectProps` | Object properties | LDAP | SIDHistory, delegation settings, etc. Use `--CollectAllProperties` for more |
| `SPNTargets` | SPN-based targets | LDAP + port scan | SQLAdmin edges — checks SQL port on hosts |
| `RDP` | RDP access | RPC | CanRDP edges |
| `DCOM` | DCOM access | RPC | ExecuteDCOM edges — needs admin, 2016+ |
| `PSRemote` | PS remoting access | RPC | CanPSRemote edges |
You can combine methods with commas:
```powershell
.\SharpHound.exe --CollectionMethods Session,LoggedOn,Group
```
### Flags & Options
SharpHound has a lot of flags. Here are the ones that actually matter on engagements:
| Flag | What It Does |
| --- | --- |
| `--Domain ` | Target a specific domain (defaults to current) |
| `--DomainController ` | Use a specific DC for LDAP queries |
| `--LDAPFilter ` | Filter LDAP results — useful for targeting specific OUs or objects |
| `--SearchBase ` | Start LDAP search from a specific DN instead of domain root |
| `--ComputerFile ` | Only enum hosts listed in the file (one per line) |
| `--OutputDirectory ` | Where to save output (defaults to current dir) |
| `--OutputPrefix ` | Prefix for output filename |
| `--ZipFilename ` | Name the output ZIP |
| `--NoZip` | Output raw JSON files instead of a ZIP |
| `--RandomizeFilenames` | Random names for output files — harder for defenders to spot |
| `--EncryptZip` | Password-protect the output ZIP |
| `--CollectAllProperties` | Grab every LDAP attribute, not just the default set |
| `--ExcludeDomainControllers` | Skip DCs during host enumeration |
| `--Throttle ` | Delay between requests in milliseconds |
| `--Jitter ` | Random variation on throttle (e.g., `--Jitter 20` = ±20%) |
### Stealth & Randomization
The `--Stealth` flag changes how SharpHound collects data. Instead of connecting to every host, it only hits hosts that are "potentially interesting" — DCs, servers with sessions, etc. There are some things to know about this flag:
- `--Stealth` has no effect on DC-only methods (LDAP queries go to DCs regardless)
- Using `--Stealth` on LocalGroup methods reverts to GPOLocalGroup (queries DC instead of each host)
- Using `--Stealth` on Session methods targets only hosts that likely have interesting sessions
- Use `--ComputerFile` to bypass LDAPFilter — you hand it an explicit target list
For OPSEC, combine `--Stealth` with `--Throttle` and `--Jitter`:
```powershell
.\SharpHound.exe --CollectionMethods Default --Stealth --Throttle 1000 --Jitter 30
```
And `--RandomizeFilenames` if you're worried about file-based detection:
```powershell
.\SharpHound.exe --CollectionMethods All --RandomizeFilenames --EncryptZip
```
### Session Loop Collection
Sessions are ephemeral. A user logs in, does some work, logs out — if SharpHound wasn't running at that exact moment, you miss it. The `--Loop` flag solves this by running session collection on a loop.
```powershell
# Collect sessions every 10 minutes for 2 hours
.\SharpHound.exe -c Session --Loop --LoopDuration 02:00:00 --LoopInterval 00:10:00
```
Each loop iteration adds new data without erasing old data. When you import multiple ZIPs into BloodHound, it merges everything — more sessions means more HasSession edges, which means more attack paths.
> **Session vs LoggedOn:** LoggedOn is more accurate but requires admin privileges on the target (2016+ / Win10 1607+). Session uses NetSessionEnum which works without admin but can miss sessions. On an engagement, run both if you have the access.
### Running from a Non-Domain-Joined Machine
If your attack box isn't domain-joined, you can still run SharpHound. You need to run it in the context of a domain user — `runas /netonly` handles this:
```powershell
# Open a shell as a domain user
runas /netonly /user:<DOMAIN>\<USERNAME> "powershell -ep bypass"

# In that shell, SharpHound will authenticate to the domain
.\SharpHound.exe --CollectionMethods All --Domain <DOMAIN>
```
The `/netonly` flag is key — it doesn't validate the password locally but uses it for all network authentication. Your local session stays the same; only outbound connections use the domain creds.
You can also set DNS manually if your machine doesn't resolve the domain:
```powershell
# Point DNS at the DC
netsh interface ip set dns "Ethernet" static <DC_IP>
```
---
## BloodHound.py — Linux Collection
**BloodHound.py** is the Python-based data collector. It runs on Linux (or anywhere Python runs) and doesn't need a Windows box at all. It authenticates to AD over LDAP and collects the same data SharpHound would — minus a few things that require direct Windows API access.
### Installation
```bash
# Install from pip
pip install bloodhound

# Or clone and install
git clone https://github.com/fox-it/BloodHound.py
cd BloodHound.py
pip install .
```
### Usage & Options
```bash
# Basic collection
bloodhound-python -u '<USERNAME>' -p '<PASSWORD>' -d <DOMAIN> -ns <DC_IP> -c All

# With specific DC
bloodhound-python -u '<USERNAME>' -p '<PASSWORD>' -d <DOMAIN> -dc <DC_FQDN> -c All

# LDAP over SSL (port 636)
bloodhound-python -u '<USERNAME>' -p '<PASSWORD>' -d <DOMAIN> -ns <DC_IP> -c All --ssl
```
Key flags:
| Flag | Purpose |
| --- | --- |
| `-u` | Username |
| `-p` | Password |
| `-d` | Domain |
| `-dc` | Specific domain controller (FQDN) |
| `-ns` | Nameserver (DC IP for DNS resolution) |
| `-c` | Collection method: `All`, `Default`, `DCOnly`, `Group`, `ACL`, `Session`, `Trusts`, `LoggedOn`, etc. |
| `--ssl` | Use LDAPS (port 636) |
| `--zip` | Output as ZIP |
| `--dns-tcp` | Use TCP for DNS queries |
The output format is the same JSON files — drop them into BloodHound just like SharpHound output.
### Kerberos Authentication
If you have a Kerberos ticket (from `getTGT.py`, `kinit`, etc.), BloodHound.py can use it:
```bash
# Set the ccache file
export KRB5CCNAME=/tmp/krb5cc_<USERNAME>

# Use -k for Kerberos auth, --auth-method kerberos
bloodhound-python -u '<USERNAME>' -d <DOMAIN> -dc <DC_FQDN> -k -c All --auth-method kerberos
```
With Kerberos, you don't need to specify a password — the TGT handles authentication. Make sure DNS resolution works for the domain and DC hostnames, or it'll fail on SPN construction.
---
## BloodHound GUI
The GUI is an Electron app built on top of Neo4j. It's where you actually look at the graph data and run queries.
### Search Bar
The search bar at the top left accepts node names. Start typing and it autocompletes. Search is case-insensitive but it helps to use the full principal name format (`USER@DOMAIN.LOCAL`). Click a result to pull up that node's info panel.
### Pathfinding
The pathfinding button (looks like a road with two markers) lets you set a start node and an end node. BloodHound finds the shortest path between them. This is the bread-and-butter query: "I've compromised user X, show me the shortest path to Domain Admins."
```plaintext
Start Node: PETER@INLANEFREIGHT.HTB
Target Node: DOMAIN ADMINS@INLANEFREIGHT.HTB
```
If no path exists, BH tells you. That doesn't mean there's no way — it means there's no path through the *collected* data. You might need more session data, or the path involves an edge type you didn't collect.
### Menu & Settings
Left sidebar icons, top to bottom:
- **Search** — node search
- **Pathfinding** — A→B shortest path
- **Upload** — import SharpHound/BH.py data
- **Export** — export graph as image
- **Settings** — toggle node labels, edge labels, dark mode, query debug mode
- **About** — version info
In **Settings**, the most useful toggle is **Query Debug Mode**. Turn this on and every pre-built query dumps its raw Cypher into a text box at the bottom. This is how you learn to write your own queries — run a built-in query, read the Cypher it generates, and modify it.
### Keyboard Shortcuts
| Shortcut | Action |
| --- | --- |
| `Ctrl+Shift+I` | Open DevTools (Electron) |
| `Ctrl+R` | Reload the interface |
| `Space` | Pause/unpause graph animation |
### Database Info
Click the hamburger menu (top-left) and select **Database Info**. This shows you counts of everything in the database: users, computers, groups, sessions, ACLs. If your numbers look low after import, something went wrong with collection or you imported incomplete data.
---
## Nodes
Every object in the graph is a node. Click any node to see its properties panel on the right side.
### Node Types
| Node Type | Icon | What It Represents |
| --- | --- | --- |
| **User** | Person silhouette (green) | AD user account — properties include displayname, enabled, lastlogon, pwdlastset, serviceprincipalnames, hasspn, admincount, owned, etc. |
| **Group** | People icon (yellow) | AD security group — shows members, admin count, and group nesting |
| **Computer** | Monitor (red) | Machine account — OS version, LAPS status, unconstraineddelegation flag |
| **Domain** | Globe (teal) | The domain object itself — functional level, trust relationships |
| **GPO** | List icon (teal) | Group Policy Object — what OUs it links to |
| **OU** | Folder (yellow) | Organizational Unit — child objects and linked GPOs |
| **Container** | Box | AD container (like the built-in Users, Computers containers) |
Right-clicking any node gives you context options: **Mark as Owned**, **Mark as High Value**, **Set as Starting Node**, **Set as Ending Node**. Marking nodes as Owned lets you track your progress through the domain and run queries like "shortest path from owned principals to Domain Admins."
### Node Properties Worth Checking
When you click a User node, scroll through the properties. Some that jump out during an assessment:
- **hasspn: true** — Kerberoastable. Get the hash, crack it offline.
- **dontreqpreauth: true** — AS-REP Roastable. Even easier than Kerberoasting.
- **admincount: true** — Was (or still is) in a protected admin group. AdminSDHolder may have applied restrictive ACLs.
- **unconstraineddelegation: true** — On a Computer node, this means the machine can impersonate any user that authenticates to it. Dangerous.
- **pwdlastset** — How old is the password? Service accounts with passwords from 2015 are candidates for cracking.
- **lastlogon** — Is this account active or stale?
---
## Edges
Edges are the relationships between nodes. This is where attack paths live. Each edge type has an **Abuse Info** tab in BloodHound that tells you exactly how to exploit the relationship.
| Edge | What It Means |
| --- | --- |
| `MemberOf` | Principal is a member of a group |
| `HasSession` | Computer has a session from this user (credentials may be in memory) |
| `AdminTo` | Principal has local admin on a computer |
| `CanRDP` | Principal can RDP to a computer |
| `CanPSRemote` | Principal can PS remote to a computer |
| `ExecuteDCOM` | Principal can execute commands via DCOM |
| `ForceChangePassword` | Can reset the target's password without knowing the current one |
| `AddMembers` | Can add members to a group |
| `GenericAll` | Full control over the target object — the most dangerous ACL |
| `GenericWrite` | Can write to any non-protected attribute (set SPN for Kerberoasting, modify logon script, etc.) |
| `WriteOwner` | Can change the object's owner — then give yourself full control |
| `WriteDacl` | Can modify the DACL — grant yourself any permission |
| `Owns` | Is the owner of the object — implicit WriteDacl |
| `AllExtendedRights` | Has all extended rights — includes things like password reset and LAPS read |
| `AddKeyCredentialLink` | Can perform Shadow Credentials attack (write to msDS-KeyCredentialLink) |
| `AddAllowedToAct` | Can modify msDS-AllowedToActOnBehalfOfOtherIdentity — Resource-Based Constrained Delegation |
| `AllowedToDelegate` | Constrained delegation — can request service tickets as any user to specific SPNs |
| `AllowedToAct` | RBCD relationship — can impersonate users to this machine |
| `GetChanges` | DS-Replication-Get-Changes (half of DCSync) |
| `GetChangesAll` | DS-Replication-Get-Changes-All (other half of DCSync) |
| `GetChangesInFilteredSet` | DS-Replication-Get-Changes-In-Filtered-Set |
| `Contains` | OU or Container contains an object |
| `GpLink` | GPO is linked to an OU |
| `HasSIDHistory` | Object has SIDHistory pointing to another object |
| `TrustedBy` | Domain trust relationship |
| `SQLAdmin` | User is a SQL admin on a host (via SPN mapping) |
| `ReadLAPSPassword` | Can read the LAPS password attribute on a computer |
| `ReadGMSAPassword` | Can read the gMSA password blob |
| `WriteSPN` | Can modify the servicePrincipalName attribute — targeted Kerberoasting |
| `DCSync` | Has both GetChanges + GetChangesAll on the domain object |
### Edge Abuse Example — ForceChangePassword
Click an edge in the graph and BloodHound shows you a help panel with four tabs: **Info**, **Abuse Info**, **Opsec Considerations**, and **References**. The Abuse Info tab gives you the exact commands to exploit the relationship.
![BloodHound ForceChangePassword abuse info showing PowerView commands](../images/m4_img_052.jpeg)
  ForceChangePassword edge — the Abuse Info tab gives you copy-paste PowerView commands
For `ForceChangePassword`, the abuse path is:
```powershell
# Create a credential object for the attacker
$SecPassword = ConvertTo-SecureString '<ATTACKER_PASSWORD>' -AsPlainText -Force
$Cred = New-Object System.Management.Automation.PSCredential('<DOMAIN>\<ATTACKER_USER>', $SecPassword)

# Create a secure string for the new password
$UserPassword = ConvertTo-SecureString '<NEW_PASSWORD>' -AsPlainText -Force

# Force the password change
Set-DomainUserPassword -Identity <TARGET_USER> -AccountPassword $UserPassword -Credential $Cred
```
Every exploitable edge has a walkthrough like this. GenericAll, WriteDacl, WriteOwner — all of them. The Opsec tab tells you what logs get generated and how likely you are to get caught. Read these.
---
## Analyzing BloodHound Data
Once data is imported, the first thing to do is get a lay of the land.
### Mapping the Domain
Search for the domain node (`INLANEFREIGHT.HTB` or whatever domain you're in). Click it. The properties panel shows:
- Number of users, computers, groups, OUs, GPOs
- Domain functional level
- Trust relationships
From here, explore the **Outbound Object Control** and **Inbound Object Control** panels to see what the domain object controls and what controls it.
![BloodHound graph showing Domain Admins attack paths with edges and nodes](../images/m4_img_058.jpeg)
  Domain Admins shortest paths — the full attack surface visible at a glance
### Pre-Built Queries
BloodHound ships with a set of pre-built queries in the **Analysis** tab (clipboard icon on the left sidebar). These are the low-hanging-fruit checks you should run first on every engagement:
| Query | Why It Matters |
| --- | --- |
| Find all Domain Admins | Know your target |
| Find Shortest Paths to Domain Admins | The money query — shows the fastest path from any user to DA |
| Find Principals with DCSync Rights | Anyone outside the expected list (Domain Controllers group, Enterprise Admins) is a misconfiguration |
| Users with Foreign Domain Group Membership | Cross-domain attack paths |
| Groups with Foreign Domain Group Membership | Same — cross-trust pivot opportunities |
| Find Computers with Unsupported OS | Old boxes = old vulns (EternalBlue, etc.) |
| Find AS-REP Roastable Users | Free hashes — no authentication needed |
| Find Kerberoastable Users | Service accounts with SPNs — request a ticket, crack offline |
| Shortest Paths to Unconstrained Delegation Systems | Get to one of these and you can grab TGTs from anyone who authenticates |
| Shortest Paths to Domain Admins from Kerberoastable Users | If a Kerberoastable user has a path to DA, cracking that hash = game over |
| Shortest Paths from Owned Principals | After marking nodes as Owned, this shows your next moves |
### Sessions & Owned Principals
**Sessions** are the glue that connects user accounts to computers. If `ADMIN_USER` has a session on `WORKSTATION01` and you have admin on `WORKSTATION01`, you can dump that user's credentials from memory. The chain: AdminTo → Computer ← HasSession ← Target User.
Session data is time-sensitive. Run SharpHound session collection multiple times throughout the day (or use `--Loop`) to build up session data. The more sessions you collect, the more attack paths appear.
**Marking nodes as Owned** — right-click a node and select "Mark as Owned" for every principal you've compromised. This unlocks queries like "Shortest Paths from Owned Principals" and helps you visually track your progress through the domain.
![BloodHound graph showing Domain Users outbound object control](../images/m4_img_056.jpeg)
  Domain Users transitive object control — any member of Domain Users has these permissions
---
## Cypher Queries
Pre-built queries only get you so far. Writing your own Cypher is where BloodHound goes from "useful tool" to "you can find anything." Turn on **Query Debug Mode** in settings to see the raw Cypher behind every built-in query — that's the fastest way to learn the syntax.
### Syntax Basics
Cypher uses ASCII art-style patterns to describe graph relationships:
- **Nodes** are wrapped in parentheses: `(n)`
- **Relationships** (edges) are wrapped in square brackets: `[r]`
- **Direction** is shown with arrows: `-[r]->` or `<-[r]-`
- **Labels** filter by type: `(n:User)`, `(g:Group)`, `(c:Computer)`
- **Properties** filter by value: `{name:"PETER@INLANEFREIGHT.HTB"}`
![Cypher query syntax diagram breaking down MATCH statement components](../images/m4_img_065.png)
  Anatomy of a Cypher query — nodes, labels, properties, relationships, and variables
A basic query looks like this:
```plaintext
MATCH (n:User {name:"PETER@INLANEFREIGHT.HTB"})-[r:MemberOf]->(g:Group)
RETURN g
```
That says: find all groups that `PETER` is a MemberOf, and return them. The variables `n`, `r`, and `g` are just labels you assign — you can call them anything.
#### Variable-Length Paths
The real power comes from variable-length relationships. `[r:MemberOf*1..]` means "follow MemberOf edges one or more hops deep" — this handles nested group memberships:
```plaintext
MATCH p=(n:User {name:"PETER@INLANEFREIGHT.HTB"})-[r:MemberOf*1..]->(g:Group)
RETURN p
```
Now you see not just direct group memberships but every group Peter inherits through nesting. The `p=` captures the entire path as a variable so BloodHound can draw it.
#### Filtering with WHERE
```plaintext
# Groups containing "ADMIN" in the name
MATCH (g:Group)
WHERE g.name CONTAINS 'ADMIN'
RETURN g.name

# Users with admincount = true
MATCH (u:User {admincount:true})
RETURN u.name

# Regex matching (case-insensitive)
MATCH (u:User)
WHERE u.name =~ '(?i)svc_.*'
RETURN u.name
```
The `=~` operator takes a regex. `(?i)` makes it case-insensitive. `.*` matches anything.
#### Path Filtering
You can filter on intermediate nodes in a path using the `nodes()` function:
```plaintext
# Find paths where the first group contains "ITSECURITY"
MATCH p=(n:User)-[r1:MemberOf*1..]->(g:Group)
WHERE nodes(p)[1].name CONTAINS 'ITSECURITY'
RETURN p
```
`nodes(p)[1]` gets the second node in the path (zero-indexed). This kind of path inspection lets you ask precise questions about specific hops in a chain.
### Advanced Queries
#### Shortest Path to Domain Admins
This is the built-in query that runs most often:
```plaintext
MATCH p=shortestPath((n)-[*1..]->(m:Group {name:"DOMAIN ADMINS@INLANEFREIGHT.HTB"}))
WHERE NOT n=m
RETURN p
```
The `shortestPath()` function finds the shortest route between two nodes. `[*1..]` means "any relationship type, one or more hops." The `WHERE NOT n=m` excludes the trivial case of Domain Admins having a path to itself.
#### Shortest Path from a Compromised User to Anything
This one is arguably the most useful custom query you'll write. When you compromise a user and the built-in "Shortest Path to Domain Admins" comes back empty, run this instead:
```plaintext
MATCH p = shortestPath((n)-[*1..]->(c))
WHERE n.name =~ '(?i)peter.*' AND NOT c=n
RETURN p
```
This searches from the compromised user to *any* node — not just Domain Admins. Maybe Peter doesn't have a path to DA, but he has GenericWrite on a service account that has AdminTo on a server that has a session from a DA. The default queries would miss that. This one won't.
Replace `shortestPath` with `allshortestPaths` to see every equal-length path, not just one:
```plaintext
MATCH p = allshortestPaths((n)-[*1..]->(c))
WHERE n.name =~ '(?i)peter.*' AND NOT c=n
RETURN p
```
> If this query returns nothing and you're sure the user has *some* kind of privilege, fall back to PowerView/SharpView ACL enumeration — BloodHound might not have collected the relevant edge type.
#### Find Dangerous Domain Users Permissions
```plaintext
MATCH p=(g:Group)-[r:Owns|WriteDacl|GenericAll|WriteOwner|ExecuteDCOM|GenericWrite|AllowedToDelegate|ForceChangePassword]->(c:Computer)
WHERE g.name STARTS WITH "DOMAIN USERS"
RETURN p
```
This finds rights that Domain Users should never have over computer objects. If Domain Users has GenericAll on a server, every authenticated user in the domain can take over that machine. You can add more edge types to the relationship filter as needed.
#### Users with Non-Empty Description Fields
This one runs in the **Neo4j browser** (`http://localhost:7474`), not in BloodHound, because it returns tabular data:
```plaintext
MATCH (u:User)
WHERE u.description IS NOT NULL
RETURN u.name, u.description
```
Admins love putting passwords in description fields. It happens more than it should.
#### All Local Admins and Their Hosts
```plaintext
MATCH (c:Computer)
OPTIONAL MATCH (u1:User)-[:AdminTo]->(c)
OPTIONAL MATCH (u2:User)-[:MemberOf*1..]->(:Group)-[:AdminTo]->(c)
WITH COLLECT(u1) + COLLECT(u2) AS TempVar, c
UNWIND TempVar AS Admins
RETURN c.name AS COMPUTER, COUNT(DISTINCT(Admins)) AS ADMIN_COUNT,
       COLLECT(DISTINCT(Admins.name)) AS USERS
ORDER BY ADMIN_COUNT DESC
```
Good for report writing — shows clients how widespread local admin access is, sorted by count.
#### Find a Specific Edge
```plaintext
# Find all WriteSPN relationships
MATCH p=((n)-[r:WriteSPN]->(m)) RETURN p

# Swap WriteSPN for any edge you're hunting
```
### Analyzing Built-In Queries
Turn on **Query Debug Mode** in BloodHound Settings. Now every pre-built query dumps its raw Cypher into the **Raw Query** box at the bottom of the screen. Run a built-in query, read the Cypher, modify it, paste it back in. That's the workflow for building your own queries.
The built-in "Shortest Path to Domain Admins" hardcodes all the relationship types instead of using `[*1..]`. That's faster because it skips Azure edges, but `[*1..]` works fine for learning and testing.
### Saving Custom Queries
BloodHound stores its config in:
- **Windows:** `%APPDATA%\bloodhound\`
- **Linux:** `~/.config/bloodhound/`
![BloodHound config directory in Windows Explorer showing customqueries.json](../images/m4_img_075.png)
  BloodHound config directory — customqueries.json is where your saved queries go
The file that matters is `customqueries.json`. By default it's empty:
```json
{"queries": []}
```
Add queries in this format:
```json
{
    "queries": [
        {
            "name": "From Peter to Anything",
            "category": "Shortest Paths",
            "queryList": [
                {
                    "final": true,
                    "query": "MATCH p = allshortestPaths((n)-[*1..]->(c)) WHERE n.name =~ '(?i)peter.*' AND NOT c=n RETURN p",
                    "allowCollapse": true
                }
            ]
        }
    ]
}
```
Saved queries show up under **Custom Queries** in the Queries tab. Click the pencil icon to edit the file directly from BloodHound.
#### Multi-Step Custom Queries
You can build interactive queries that prompt the user to select a node. This two-step query first lists all Owned nodes, lets you pick one, then finds all paths from it:
```json
{
    "queries": [
        {
            "name": "Search From Owned to Anything",
            "category": "Shortest Paths",
            "queryList": [
                {
                    "final": false,
                    "title": "Select the node to search...",
                    "query": "MATCH (n {owned:true}) RETURN n.name",
                    "props": {
                        "name": ".*"
                    }
                },
                {
                    "final": true,
                    "query": "MATCH p = allshortestPaths((n)-[*1..]->(c)) WHERE n.name = $result AND NOT c=n RETURN p",
                    "allowCollapse": true,
                    "endNode": "{}"
                }
            ]
        }
    ]
}
```
The first query (`final: false`) returns owned nodes. The user picks one, and it gets passed as `$result` to the second query (`final: true`). Reload BloodHound or click the refresh icon after editing `customqueries.json`.
The built-in queries live in `PrebuiltQueries.json` in the BloodHound install directory (or on GitHub). Worth reading through — there are a lot of good query patterns in there.
---
## BloodHound for Blue Teams
Everything above is written from an offensive angle, but blue teams benefit just as much. The same paths an attacker would walk are the paths a defender needs to close. Two tools build on top of BloodHound data specifically for defensive use: **BlueHound** and **PlumHound**.
### [BlueHound](https://github.com/zeronetworks/BlueHound)
BlueHound automates the cycle of collecting data, analyzing it, and generating reports. It sits on top of Neo4j and pulls from the same data BloodHound uses.
Main features:
- Automated SharpHound collection on a schedule (daily, weekly, monthly)
- Pre-built dashboards showing attack paths, Kerberoastable users, admin sessions on non-DC machines
- Custom dashboard creation — write Cypher queries and visualize them as graphs, tables, or charts
- Import/export configurations so teams can share monitoring setups
![BlueHound dashboard showing six panels: paths from vulnerable hosts, DA sessions on non-DCs, shortest paths to DA, Kerberoastable paths, paths to crown jewels, and ransomulator chart](../images/m4_img_078.png)
  BlueHound dashboard — six panels showing different risk views of the AD environment
#### Installation
```powershell
# Download from GitHub releases — comes as a zip
PS C:\Tools> Expand-Archive .\BlueHound-win32-x64-1.1.0.zip .

# Run BlueHound.exe, login with Neo4j creds (same as BloodHound)
# Default: neo4j / Password123
```
#### Setting Up Data Collection
In BlueHound, go to **Data Import** and configure SharpHound as the data source. Set the tool path to your SharpHound binary, configure the collection arguments, and set a schedule. BlueHound will run SharpHound automatically and import the results.
#### Useful Things to Monitor
- Admins with sessions on non-DC machines (credential exposure)
- Domain Users with dangerous rights (GenericAll, WriteDacl on computers)
- Paths from Kerberoastable users to DA (these should be zero)
- Users with local admin on multiple computers (lateral movement surface)
- Accounts that don't require pre-auth (AS-REP Roastable)
- Users with excessive active sessions
#### Custom Dashboard Queries
BlueHound lets you add custom panels. Click the `+` icon, name the report, and add a Cypher query. Example — count of enabled users:
```plaintext
MATCH (u:User {enabled:true})
RETURN COUNT(u)
```
You can import/export dashboards as JSON, so you can share your monitoring setup across teams or engagements.
### [PlumHound](https://github.com/PlumHound/PlumHound)
PlumHound wraps Cypher queries into operational reports. Where BlueHound is a dashboard, PlumHound is a reporting engine — it runs queries against Neo4j and outputs results as text, CSV, or HTML.
Its killer feature is the **Path Analyzer** (`-ap`). Give it a start node and an end node, and it tells you which specific relationship to remove to break the attack path. This is actionable — instead of "fix your AD," you can hand an admin a specific permission to revoke.
#### Installation
```bash
cd C:\Tools\PlumHound
python -m pip install -r requirements.txt

# Quick test
python PlumHound.py --easy -p Password123
```
#### Path Analyzer
```powershell
# What relationships need to be removed to break the path from Domain Users to WS01?
python PlumHound.py -p Password123 -ap "DOMAIN USERS@INLANEFREIGHT.HTB" "WS01.INLANEFREIGHT.HTB"
```
Output tells you exactly which edges to cut:
```plaintext
Removing the relationship GpLink between YOURPOLICY@INLANEFREIGHT.HTB and OU@INLANEFREIGHT.HTB breaks the path!
Removing the relationship Contains between OU@INLANEFREIGHT.HTB and WS01.INLANEFREIGHT.HTB breaks the path!
```
Not every recommendation is safe to implement. Removing a DC from the Domain Controllers container would break the path, sure, but it'd also break your domain. Use judgment.
> Other tools in this space: **ImproHound** (identifies attack paths by breaking down the AD tier model) and **GoodHound** (prioritizes remediation by finding the busiest paths to high-value targets).
---
## Azure Enumeration
BloodHound isn't limited to on-prem AD. Starting with version 4.x, it supports Azure (Entra ID) environments — different node types, different edge types, but the same graph-based approach to finding attack paths.
### Azure Nodes
| Node | Description |
| --- | --- |
| `AZTenant` | Azure AD tenant — the dedicated Azure AD instance an org uses |
| `AZUser` | Azure AD user account |
| `AZGroup` | Azure AD group |
| `AZApp` | Azure AD application registration |
| `AZSubscription` | Azure subscription — the billing/resource container |
| `AZResourceGroup` | Resource group — groups Azure resources that share a lifecycle |
| `AZVM` | Azure virtual machine |
| `AZDevice` | Azure AD registered/joined device |
| `AZServicePrincipal` | Service principal — the identity applications use to access resources |
### Azure Edges
| Edge | What It Means |
| --- | --- |
| `AZAddMembers` | Can add members to a group or directory role |
| `AZAddOwner` | Can add owners to a subscription or management group |
| `AZAppAdmin` | Application administrator role |
| `AZCloudAppAdmin` | Cloud application administrator role |
| `AZContains` | Group or role contains a member |
| `AZContributor` | Contributor role at a resource scope — can manage all resources in that scope |
| `AZExecuteCommand` | Can execute commands on a VM |
| `AZGetCertificates` | Can retrieve certificates |
| `AZGetKeys` | Can retrieve keys |
| `AZGetSecrets` | Can retrieve secrets (Key Vault) |
| `AZGlobalAdmin` | Global Administrator — full control over everything |
| `AZKeyVaultContributor` | Can manage key vaults at resource/group level |
| `AZManagedIdentity` | Resource has a managed identity for authentication |
| `AZOwns` | Owns a resource |
| `AZPrivilegedRoleAdmin` | Built-in role with full access to Azure AD and all services |
| `AZResetPassword` | Can reset passwords for other users |
| `AZRunAs` | Can impersonate another account (scheduled task, service, etc.) |
| `AZUserAccessAdministrator` | Can manage user access to Azure resources |
| `AZVMAdminLogin` | Can login to a VM as admin |
Not all Azure edges are documented in BloodHound yet. Cloud environments change fast — new services and permission models show up regularly, and the edge definitions need to keep pace.
### AzureHound
[**AzureHound**](https://github.com/BloodHoundAD/AzureHound) is the Azure equivalent of SharpHound. It's a Go binary that collects data from Azure AD and Azure Resource Manager via the MS Graph and Azure REST APIs. No dependencies — runs on any OS.
Authentication options:
- Username and password
- JSON Web Token (JWT)
- Refresh token
- Service principal secret
- Service principal certificate
```powershell
# Collect everything from Azure using username/password
.\azurehound.exe -u "<USER>@<TENANT>.onmicrosoft.com" -p "<PASSWORD>" list --tenant "<TENANT>.onmicrosoft.com" -o all.json
```
The output is a single JSON file. Import it into BloodHound the same way you'd import SharpHound data — drag and drop.
One thing to be aware of: Azure AD users don't have read access to all objects by default (unlike on-prem AD where any domain user can read most LDAP attributes). The data you get from AzureHound depends on the privileges of the account you authenticate with. A user without subscription-level Reader role won't see VMs, Key Vaults, or resource groups.
![BloodHound Azure graph showing Isabella's transitive object control over multiple users, groups, and resources](../images/m4_img_103.jpeg)
  Azure Transitive Object Control — Isabella (Password Admin) can reset passwords for multiple users, each leading to different resources
#### TheEdgeMaker
For lab practice, HTB provides **TheEdgeMaker** — a PowerShell script that creates intentionally misconfigured Azure resources (users, groups, role assignments, Key Vaults, VMs) so you have realistic edges to explore in BloodHound. Don't run this in production. It creates weak configurations on purpose.
```powershell
# Run as admin after connecting to Azure
PS C:\Tools\TheEdgeMaker> .\TheEdgeMaker.ps1

# Follow the prompts — it creates users, resource groups, VMs, Key Vaults
# Note the tenant name it outputs — you need it for AzureHound
```
### PowerZure
[**PowerZure**](https://github.com/hausec/PowerZure) is to Azure what PowerView is to on-prem AD — a PowerShell framework for enumeration and exploitation. It wraps Azure API calls into offensive cmdlets.
```powershell
# Connect to Azure
$username = "<USER>@<TENANT>.onmicrosoft.com"
$password = ConvertTo-SecureString "<PASSWORD>" -AsPlainText -Force
$cred = New-Object System.Management.Automation.PSCredential $username, $password
Connect-AzAccount -Credential $cred

# Import PowerZure
Import-Module .\PowerZure.psd1
```
Key PowerZure functions split into two categories:
#### Info Gathering
| Function | Purpose |
| --- | --- |
| `Get-AzureCurrentUser` | Current user's roles and permissions |
| `Get-AzureADUser` | Info on a user or all users, including roles |
| `Get-AzureADGroupMember` | Members of a specific group or all groups |
| `Get-AzureADRoleMember` | Members of a directory role |
| `Get-AzureTarget` | What you have access to based on your role and scope |
| `Get-AzureTenantId` | Tenant ID for a domain |
| `Get-AzureRole` | Members of an Azure RBAC role |
| `Get-AzureRolePermission` | Roles with a specific permission |
| `Get-AzureSQLDB` | SQL databases on a server |
| `Get-AzureRunAsAccount` | RunAs accounts used by Automation Accounts |
| `Get-AzureManagedIdentity` | Managed identities and their role assignments |
| `Show-AzureKeyVaultContent` | Contents of a Key Vault |
| `Show-AzureStorageContent` | Storage containers, shares, and tables |
#### Operational (Attack)
| Function | Purpose |
| --- | --- |
| `Set-AzureADUserPassword` | Reset a user's password |
| `Add-AzureADGroupMember` | Add a user to a group |
| `Add-AzureADRole` | Assign an Azure AD role to a user |
| `Add-AzureADSPSecret` | Add a secret to a service principal |
| `New-AzureADUser` | Create a new Azure AD user |
| `Invoke-AzureRunCommand` | Run a command on a VM |
| `Get-AzureKeyVaultContent` | Read secrets, keys, certificates from a Key Vault |
| `Get-AzureRunAsCertificate` | Steal a RunAs certificate for impersonation |
| `Get-AzureRunbookContent` | Read Automation Runbook code |
| `New-AzureBackdoor` | Create a backdoor via Service Principal |
| `Set-AzureElevatedPrivileges` | Elevate from Global Admin (Azure AD) to User Access Admin (Azure RBAC) |
| `Invoke-AzureCustomScriptExtension` | Run a script on a VM via Custom Script Extension |
### Azure Attack Chains
#### Reading an Azure Key Vault
Scenario: You've compromised Isabella (Password Administrator). BloodHound shows she can reset Ava Taylor's password, and Ava has AZContributor on a Key Vault. The attack chain:
![BloodHound graph showing attack path from Isabella to Key Vault through Ava Taylor](../images/m4_img_104.jpeg)
  Attack path: Isabella → AZResetPassword → Ava → AZContributor → Key Vault
- Reset Ava's password using Isabella's Password Admin role:
```powershell
Set-AzureADUserPassword -Username <AVA_UPN> -Password <NEW_PASSWORD>
```
- Authenticate as Ava:
```powershell
$username = "<AVA_UPN>"
$password = ConvertTo-SecureString "<NEW_PASSWORD>" -AsPlainText -Force
$AvaCreds = New-Object System.Management.Automation.PSCredential $username, $password
Connect-AzAccount -Credential $AvaCreds
```
- List the secrets in the Key Vault:
```powershell
Get-AzKeyVaultSecret -VaultName <VAULT_NAME>
```
- Read the secret value (stored as SecureString, needs conversion):
```powershell
$secret = Get-AzKeyVaultSecret -VaultName <VAULT_NAME> -Name <SECRET_NAME>
[System.Net.NetworkCredential]::new('', $secret.SecretValue).Password
```
#### Executing Commands on an Azure VM
Same starting point — Isabella compromised. BloodHound shows she can reset Madison's password, and Madison has AZVMAdminLogin or a role that grants RunCommand on a VM.
- Reset Madison's password, authenticate as Madison (same flow as above).
- Run commands on the VM — two methods:
```powershell
# Method 1: PowerZure (simpler syntax)
Invoke-AzureRunCommand -VMName "AZVM-01" -Command "whoami"

# Method 2: Az PowerShell module (more verbose but doesn't need PowerZure)
Invoke-AzVMRunCommand -ResourceGroupName "<RG_NAME>" -CommandId "RunPowerShellScript" -VMName "<VM_NAME>" -ScriptString "whoami"
```
Both return `nt authority\system` — commands execute as SYSTEM on the target VM.
> Some PowerZure functions break as Azure APIs change. If a PowerZure command doesn't work, fall back to the `Az` and `AzureAD` PowerShell modules directly. They're Microsoft's official modules and stay current.
---
## Cypher Query Cheat Sheets
Community-maintained lists of useful queries:
- Jeff McJunkin's BloodHound Cypher Queries — extensive gist covering most common scenarios
- Hausec's BloodHound Cypher Cheatsheet — organized by category with explanations
- The Dog Whisperer's Handbook — deep-dive paper on BloodHound graph analysis
