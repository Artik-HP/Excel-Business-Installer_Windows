# Security Review: Excel-Business-Installer_Windows

## Scope

Static security review of critical StoreFlow 5.5.0 trust boundaries and independent License Manager. Coverage is partial: 72 files fully reviewed, selected additional call paths traced, not every inventory file audited.

- Scan mode: repository
- Target kind: git_worktree
- Target ID: target_sha256_1246feafa4d5f508b545202f67c50a0b51f4122be45c94c9674958b916de12a0
- Revision: 87f5636486c7b176dbda42b813acf97beaf717c3
- Snapshot digest: codex-security-snapshot/v1:sha256:a34b7a52c12bfa6937966e835390d8cfce37d33902aa6f4422f5559b30c7b508
- Inventory strategy: repository
- Included paths: .
- Excluded paths: none

Limitations and exclusions:
- 3328 inventory files were not all individually audited.
- No execution of resource-exhaustion payloads; no live profiles, private issuer state, network services, deployed endpoints or signing certificates inspected.
- Functional remediation follows this frozen 87f5636 snapshot and is recorded separately in the project audit report.
- Excluded node_modules/\*\*, local-work/\*\*, external live private issuer storage: Ignored dependencies, generated output and live private user state are outside source review.

### Scan Summary

| Field | Value |
| --- | --- |
| Scan outcome | completed |
| Reportable findings | 1 |
| Severity mix | low: 1 |
| Confidence mix | high: 1 |
| Coverage | partial |
| Validation mode | offline static review, independent baseline, architecture and parser investigation, parent validation and attack-path calibration |

Canonical artifacts: `scan-manifest.json`, `findings.json`, and `coverage.json`. This report is a deterministic projection of those files.

## Threat Model

Generated architecture model for repository scope '.' at HEAD 87f5636486c7b176dbda42b813acf97beaf717c3, based on offline, read-only source inspection. StoreFlow 5.5.0 is a Windows Electron inventory, purchasing, reporting, Excel/table processing and automation application. Its sandboxed React renderer calls a finite IPC action API; Electron main owns local session authorization, native dialogs, encrypted integration credentials, HTTP transport and privileged OS operations; a worker thread owns Service, SQLite, ledger operations, table processing and automation. Separately runnable owner software comprises the offline Windows License Manager, an owner CLI issuer, an optional HTTP SFK/SF2 licensing service and an optional Neon snapshot bridge. Client packaging enumerates dist/assets/docs and does not package issuer source or its administrative profile. Normal customer, developer/test, smoke, launcher-selected profile, verification-artifact, installed background-task and optional server/container startup paths have distinct effective resources. Architecture mapping is not completed security-audit coverage. Evidence: package.json:11-32; src/preload.ts:5-35; src/main.ts:154-186; src/main.ts:834-920; src/core/worker.ts:11-62; electron-builder.cjs:19-45.

### Assets

- Inventory and financial integrity: the active Service database is \<effective userData\>/storeflow.sqlite; demo uses \<effective userData\>/demo.sqlite. Native SQLite uses foreign keys, WAL and synchronous FULL; ledger postings and returns run in BEGIN IMMEDIATE transactions, repeat IDs are checked against input fingerprints, and historical tables have immutable-history triggers. The user-provided invariants are integer kopecks, thousandth quantities, atomic/idempotent postings, immutable posted documents and original-cost returns. Representative enforcement: src/core/service.ts:78-116; src/core/database.ts:63-80; src/core/database.ts:162-170; src/core/ledger.ts:296-311; src/core/ledger.ts:452-485; src/core/migrations.ts:30-44; src/core/numbers.ts:42-56. This architecture pass does not establish every ledger path's correctness.
- Customer authentication material and authority: \<effective userData\>/users.json contains salted scrypt PIN/recovery hashes and local roles; the current session lives in main memory. The application explicitly describes this as protection against unauthorized actions in its UI, while database/filesystem access remains governed by Windows ownership and the database is unencrypted. Evidence: src/main.ts:334-344; src/main.ts:669-678; src/main.ts:886-908; src/core/auth/users.ts:18-21; src/core/auth/users.ts:49-62; src/core/auth/users.ts:161-180.
- Customer license state: normal packaged and ordinary non-test startup use app.getPath('appData')/StoreFlowAccess/access.json and (LOCALAPPDATA || appData)/StoreFlowAccess/access.json. A packaged --verify profile override does not change these production activation locations. Developer isolated-test and smoke startup use \<effective userData\>/access-primary.json and access-mirror.json. An explicitly marked verification artifact instead embeds verificationRoot and derives verificationRoot/sha256(effective userData)/a.json and b.json. The signed code, random installation UUID, first-trial time, maximum observed time and denied state are important assets; checksums detect corruption rather than provide a secret MAC. Evidence: src/main.ts:296-306; src/main.ts:850-863; src/core/licensing.ts:54-108; docs/LICENSE_SECURITY.md:27-38.
- Issuer identity and license authority: offline Windows License Manager stores licenses.sqlite under (LOCALAPPDATA || appData)/ExcelBusinessLicenseManager, with PKCS8 identity and stored issued codes encrypted through safeStorage; its optional UI password is a separate scrypt-based gate. Its CSV exports and clipboard intentionally disclose full issued codes to the owner; encrypted backup includes issuer identity and administrative records. Issuer authority must remain separate from ordinary customer roles. Evidence: license-manager/main.cjs:6-10; license-manager/main.cjs:27-39; license-manager/main.cjs:50-86; license-manager/store.mjs:24-58; license-manager/store.mjs:66-80; license-manager/store.mjs:131-183.
- External-service credentials and private business content: connectors.json, integrations.json and connections.json are derived from effective userData and are read by main-side stores with safeStorage. HTTP recipients depend on the configured provider; LLM requests go to configured baseUrl plus /chat/completions, carry a Bearer credential when configured, and can include conversation text and attached-file extracts unless allowFileContent is explicitly false. Evidence: src/main.ts:864-907; src/core/integrations/chat-model.ts:143-188.
- Recoverable customer work and exported records: local backups live under \<effective userData\>/backups, backup policy in backup-policy.json, recovered bundled files in \<effective userData\>/recovered/r-\*/ with generated filenames, trading checkpoints in \<effective userData\>/trade-recovery-v1/sha256(principal)/(real|demo)/, and license-expiry work rescue in \<effective userData\>/access-recovery/\<timestamp\>-\<random\>/. Native save dialogs additionally allow deliberate exports to owner-selected locations. Evidence: src/core/backup-center.ts:49-76; src/core/backup-center.ts:290-346; src/core/trading/recovery.ts:38-74; src/core/license-recovery.ts:8-25; src/main.ts:1173-1198.
- Optional server assets: licensing service owns \<resolved configured data directory\>/licenses.json and writer.lock and consumes an external encrypted signing-key file plus process-environment passphrase. Compose maps host data to /var/lib/storeflow-licenses and host encrypted signing key to /run/secrets/signing.pem. Neon bridge holds DATABASE_URL only server-side and uses one configured bridge token for the trusted organization/database rather than individual customer tenancy. Evidence: server/license-manager/server.mjs:61-78; server/license-manager/engine.mjs:24-60; server/license-manager/compose.yaml:8-25; server/neon-bridge/server.mjs:19-29; server/neon-bridge/server.mjs:86-96.
- Privileged execution and software supply: update installers are \<effective userData\>/updates/sf-update-\<GitHub SHA256\>.exe after verified download, bound to an in-memory download ID and rehashed before launch. Installed background-task configuration is \<effective userData\>/background.json and a Windows task running the current installed executable as the current user at LeastPrivilege. The optional Docker connector invokes the host docker executable with fixed argument arrays and inherits the current Windows user's Docker authority. Evidence: src/main.ts:868; src/main.ts:1043-1062; src/core/updates.ts:59-85; src/core/updates.ts:91-153; src/core/background.ts:25-43; src/core/connectors/index.ts:14-21; src/core/connectors/index.ts:179-185.

### Trust Boundaries

- Renderer to Electron main: renderer has contextIsolation, sandbox, disabled nodeIntegration, webSecurity, a denied new-window handler, navigation restricted to its packaged file URL and blocked webview attachment. Preload exposes storeflow.call and selected events/pathForFile, not arbitrary filesystem/SQL access. Main checks the sender WebContents, exact main frame and expected file URL, finite action membership, authorization and Zod payload schema. Evidence: src/main.ts:154-186; src/main.ts:1004-1041; src/preload.ts:5-35.
- Customer roles to privileged main operations: authorize rejects internal actions, applies licensing, then permits public actions or checks the current role's capability when local protection is enabled. With no users/protection, the UI deliberately runs with owner-like local authority. Main rechecks authorization after native dialogs and carries caller capabilities/principal/authority epoch to the worker; selected sensitive responses are rechecked after await. This does not create isolation from a process that already controls the same Windows user's files. Evidence: src/main.ts:334-344; src/main.ts:669-678; src/main.ts:1260-1278; src/core/auth/users.ts:18-21.
- Main to worker: workerData supplies the effective data directory and license configuration; requests use a serialized queue, Service revalidates schemas and licensing, and trading workflows/checkpoints additionally enforce caller capability, principal and authority epoch. The worker is a trusted thread with filesystem and SQLite authority, not a separate OS sandbox. Its outbound host calls broker PDFs, sync, external sends and licensing HTTP through main, whose license-request route is constrained to configured base/v1/{activate,trial,check,deactivate}. Evidence: src/main.ts:515-528; src/main.ts:909-920; src/core/worker.ts:11-62; src/core/worker.ts:95-147; src/core/service.ts:317-350; src/core/modules/trading.ts:30-42; src/core/modules/trading.ts:65-76.
- Imported tables, workbook sessions and model proposals to inventory writes are distinct interfaces. Excel/table work is file-oriented and can remain a preview/export without ledger mutation; trading sessions are principal/mode scoped, and a current plan must match the session revision before transfer work proceeds. Ledger postings then have their own transactional, idempotency and immutable-history controls. Model output is locally parsed into supported intent/edit structures, and does not itself obtain main/worker IPC authority. Evidence: src/core/modules/trading.ts:65-76; src/core/ledger.ts:296-311; src/core/migrations.ts:30-44; src/core/integrations/chat-model.ts:143-188; src/main.ts:619-641.
- Backups and imported automation definitions to restored authority: backup restore uses an in-memory preview ticket, archive hash, mode and explicit confirmation; recovered bundled tables receive generated paths under recovered/r-\*/. Database restore disables restored workflows, clears queued/awaiting/running state as implemented, and preserves a rollback copy. Folder trust is kept outside SQLite in workflow-folders.json, and workflow import clears folder bindings and disables the imported definition. A restored database alone is therefore not intended to grant external folder access. Evidence: src/core/backup-center.ts:290-346; src/core/service.ts:574-641; src/core/workflow/trust.ts:4-16; src/core/workflow/engine.ts:120-129; src/core/workflow/engine.ts:416-430.
- Customer to software issuer: client validates SF1/SF2 using its embedded Ed25519 public key. SF1 can optionally bind the installation UUID; SF2 additionally binds a device and a bounded signed lease. Ordinary customer UI roles do not grant signing-key access. The owner Windows License Manager and owner CLI intentionally possess signing authority; packaging the client is a separate developer/release trust boundary. Evidence: src/core/licensing.ts:16-35; license-manager/store.mjs:52-80; scripts/activation-owner.mjs:8-28; electron-builder.cjs:19-45.
- Windows issuer UI to privileged issuer store: manager renderer is sandboxed and uses a separate finite IPC API; main checks sender/page, limits request size and serializes operations. Store.require/password state gates sensitive operations, while native dialogs and confirmations gate initialization, replacement, exports and backup restore. The same Windows account remains the DPAPI/OS trust domain. Evidence: license-manager/main.cjs:41-86; license-manager/store.mjs:24-58; license-manager/store.mjs:66-80.
- Optional licensing HTTP client to service: public /v1 routes accept client activation/trial/check/deactivation inputs; /admin routes require an admin bearer token hash and browser-origin checks, with native startup restricted to loopback by default. Compose deliberately sets remote-admin permission for its container-side listener and relies on host-loopback port publication plus the Caddy path filter to keep administrative routes off the public TLS endpoint. These are separately enforced controls, and actual deployment is unverified. Evidence: server/license-manager/server.mjs:18-57; server/license-manager/server.mjs:61-78; server/license-manager/compose.yaml:8-25; server/license-manager/Caddyfile:1-5.
- Main to external HTTP services: integration/connection/connector stores decrypt credentials in main and give only purpose-specific requests to net.fetch; configured recipients receive the requested business data or notification content. LLM attachment privacy is an explicit setting with default behavior allowing attachments unless set false. Connector mutations have an additional confirmed flag, while Docker uses shell:false and finite command argument construction; neither the LLM nor untrusted document text is an authorization principal for these interfaces. Evidence: src/main.ts:864-907; src/core/integrations/chat-model.ts:143-188; src/core/connectors/index.ts:39-70; src/core/connectors/index.ts:14-21; src/core/connectors/index.ts:179-185.
- Optional Neon bridge token holder to database: bridge authorizes a single configured token, rejects browser Origin, exposes fixed bounded snapshot/health routes, issues parameterized server-owned SQL and an atomic snapshot/audit transaction, and never accepts client DATABASE_URL or arbitrary SQL. This is an organization/database authority boundary; source does not establish per-person or per-tenant isolation. Evidence: server/neon-bridge/server.mjs:19-80; server/neon-bridge/server.mjs:86-96.
- Published GitHub release to installer execution: Updates fixes the repository, accepted stable setup filename, GitHub host/prefix and allowed redirect hosts, requires GitHub SHA256 and size, caches under generated names, and rechecks hash/signature before launch. Main additionally requires the danger-capable operation, native confirmation, verified backup and session/epoch rechecks. Invalid signatures block; unsigned/unavailable signatures can proceed after an explicit trust warning, so this is not a verified-publisher-only policy. Evidence: src/core/updates.ts:59-85; src/core/updates.ts:91-153; src/main.ts:1043-1062.
- Developer/local launcher to selected build/profile: OPEN_STOREFLOW reads local-work/CURRENT.json through source helpers, verifies selected executable/ASAR against the manifest and confines resolved paths against escaping/junctions, then sets STOREFLOW_TEST_DATA and starts --verify. These are trusted local developer/operator choices, not remote input. The actual ignored CURRENT and selected binary/profile were intentionally not inspected. Evidence: OPEN_STOREFLOW.ps1:6-23; scripts/storeflow-local.ps1:44-69; scripts/storeflow-local.ps1:74-119.

### Attacker Capabilities

- An untrusted supplier/customer can provide a workbook, CSV/table, saved trading session, imported workflow, backup, textual content or a link/content subsequently selected by an authorized local user. Their starting control is file content, not filesystem ownership, arbitrary IPC invocation or issuer private-key access. Material added capability would be unauthorized main/worker operations, unintended file access, ledger mutation, credential disclosure or resource exhaustion; this pass records those boundaries without asserting findings.
- An ordinary local StoreFlow employee can use the finite UI/IPC actions permitted by their current role when protection is enabled; they do not thereby possess owner-only capabilities, the issuer profile, a provider token in plaintext or OS administrator rights. Renderer code compromise would first face main sender/schema/authorization boundaries rather than directly acquire Node/fs/SQL.
- A network peer or compromised external service can return API/model/release/connection data and control only the response for a recipient the owner configured or the fixed release endpoint. It does not inherently control saved configuration, main's session identity, native confirmation or cryptographic signing authority.
- A remote caller of an actually deployed optional licensing service can access its public /v1 routes; /admin bearer authority and proxy/listener configuration are separate prerequisites. A bridge token holder has the bridge's organization/database snapshot capability; no individual-user tenancy should be inferred.
- A customer who fully controls the same Windows account, its files or the whole OS can read/modify an unencrypted customer database and replace/delete local state, and same-account code may use that account's protected credentials. Such existing authority is explicitly outside the claimed protection of local PINs, DPAPI and offline trial checks. It must not be reported as newly gained remote or cross-user privilege. Evidence: src/core/auth/users.ts:18-21; docs/LICENSE_SECURITY.md:27-38.
- The owner issuer, developer/release operator and Docker-authorized Windows user are privileged actors by design. Generating signatures, replacing the embedded public key during a trusted build, publishing a new release or operating the user's Docker context are not abilities granted to an ordinary customer by the application. Any escalation claim requires a lower-authority actor reaching those operations.

### Security Objectives

- Maintain the user-supplied ledger guarantees: integer financial/quantity representation; atomic and idempotent document postings; immutable posted history; original-cost returns; additive numbered migrations; separate demo data. Evidence for representative controls: src/core/numbers.ts:42-56; src/core/database.ts:162-170; src/core/ledger.ts:296-311; src/core/ledger.ts:452-485; src/core/migrations.ts:30-44; src/core/service.ts:78-85.
- Keep the renderer within the finite validated IPC API; perform role, license, principal and current-session checks at the component that owns sensitive actions. Preserve trusted worker/main authority separation without claiming OS isolation between those threads. Evidence: src/main.ts:154-186; src/main.ts:669-678; src/main.ts:1004-1041; src/main.ts:1260-1278; src/core/worker.ts:95-147.
- Accept customer activation only under the configured issuer's public key; enforce signed validity/device/version/feature conditions and expiry while preserving permitted read/export/recovery work. Existing issuer identity and live administrative material must not be duplicated, rotated or accessed during this review, per provided user/parent context. Evidence: src/core/licensing.ts:16-35; src/core/licensing.ts:145-177; src/shared/licensing.ts:39-64; src/core/license-recovery.ts:8-25.
- Protect owner signing identity at rest, require the issuer's local administrative authority for issuance/export/restore, and keep its privileged software and private data out of the client package. Be explicit that full issued codes intentionally leave through owner CSV/clipboard export and encrypted backups contain the private issuer identity. Evidence: license-manager/store.mjs:24-80; license-manager/store.mjs:131-183; license-manager/main.cjs:50-86; electron-builder.cjs:19-28.
- Bind preview/approval/application to the same resource, principal, mode, revision or digest where the workflow provides those controls; do not let backup/workflow import restore unrelated local capability grants or overwrite source files during safe recovery. Evidence: src/core/backup-center.ts:290-346; src/core/modules/trading.ts:30-42; src/core/modules/trading.ts:65-76; src/core/workflow/trust.ts:4-16; src/core/workflow/engine.ts:416-430; src/core/assistant/file-edit.ts:611-649.
- Limit external disclosure to the configured service, payload and authorized operation; keep secrets in main/issuer/server storage, use bounded transport/parser limits and preserve the separate controls for connector mutation, AI proposals, update execution, background tasks and public server endpoints. Evidence: src/main.ts:515-528; src/main.ts:864-907; src/core/integrations/chat-model.ts:143-188; src/core/connectors/index.ts:39-70; src/core/updates.ts:91-153; server/license-manager/server.mjs:18-57; server/neon-bridge/server.mjs:19-80.

### Assumptions

- Review scope and provenance: only current non-ignored source was inspected; no application code was executed, no services contacted, no source changed, no live profiles/databases/private keys/owner-license.txt opened, and no independent scan or further delegation started. Formal scan coverage and vulnerability validation remain the parent's work. HEAD was verified as 87f5636486c7b176dbda42b813acf97beaf717c3.
- Policy resolution: the supplied offline resolve-security-md helper exited successfully with empty stdout for this repository/scope. No scoped SECURITY.md content was supplied by that helper. The explicit user AGENTS constraints and parent review restrictions still apply.
- Normal Windows appData/userData values are OS/Electron-derived; actual user paths, active selected binary/profile, existing anchors, live issuer fingerprint and deployment are outside this read-only scope. The public client configuration is a packaged trust input; its actual correspondence to a live issuer was not asserted.
- The production activation mirrors are independent from ordinary userData/profile relocation, but their independence depends on actual appData and LOCALAPPDATA values. If LOCALAPPDATA is absent/equal to appData, both expressions can resolve to the same path; source does not manufacture an independent OS location. Developer isolated tests, smoke and verification editions have deliberately different anchor formulas. Evidence: src/main.ts:850-863; docs/LICENSE_SECURITY.md:27.
- The documentation's 'no file contents' description in src/shared/integrations.ts:69-72 is stale relative to the actual chat consumer: optional attachment extracts are serialized into messages, and allowFileContent only blocks them when explicitly false. This established documentation/consumer discrepancy is retained without treating authorized attachment submission as a vulnerability. Evidence: src/shared/integrations.ts:69-88; src/core/integrations/chat-model.ts:143-188.
- The optional licensing server is not required for current offline SF1 use. Offline UUID binding is installation state rather than hardware attestation; offline seats are accounting terms, remote revocation/global activation counts cannot be assumed, and local deactivation does not revoke already copied signed codes. These are documented model limits, not established implementation vulnerabilities. Evidence: docs/LICENSE_SECURITY.md:35-42; src/core/licensing.ts:16-35.
- Native licensing startup resolves the repository exclusion root from server/license-manager/../.., while Dockerfile flattens server/license-manager into /opt/license-manager, making the same calculation '/'. Container protection must therefore be assessed using its actual mounted paths, filesystem permissions and service controls, not by assuming the native source-root calculation denotes the copied application directory. Compose host mount locations and their ACLs are operator-supplied and unverified. Evidence: server/license-manager/server.mjs:64-74; server/license-manager/Dockerfile:2-6; server/license-manager/compose.yaml:15-25.
- Public remote-admin isolation for the optional licensing container is a deployment obligation: compose sets REMOTE_ADMIN=1 and listens on 0.0.0.0 inside the container, publishes host loopback only, and the supplied Caddyfile exposes only /v1/\* and /health. Replacing those host/proxy controls changes exposure. No running deployment or firewall was verified. Evidence: server/license-manager/server.mjs:33-42; server/license-manager/compose.yaml:8-21; server/license-manager/Caddyfile:1-5.
- Authenticode and license signatures have different jobs. The source permits unsigned/unavailable update signatures after a native warning but rejects invalid signatures; docs require a real certificate for commercial EXEs. No real certificate, release publication, installer signing or shipped binary state was verified. Evidence: src/core/updates.ts:145-153; src/main.ts:1048-1062; docs/LICENSE_SECURITY.md:39-40.
- Background operation runs as the current interactive Windows user at LeastPrivilege and uses the installed executable/default Electron data path; it is not a service account or elevated scheduler. Portable/developer startup does not automatically establish installed-task support. Evidence: src/core/background.ts:25-43; src/main.ts:834-845.
- Neon bridge deployment, DATABASE_URL account rights, TLS termination and external-service provider scopes are prerequisites outside inspected source. One bridge token is one organization/database authority and is not evidence of multitenancy. Evidence: server/neon-bridge/server.mjs:19-29; server/neon-bridge/server.mjs:86-96.

## Findings

| Finding | Severity | Confidence | Detailed write-up |
| --- | --- | --- | --- |
| [Bound total ODS row expansion across worksheets](#finding-1) | low | high | inline below |

### Confidence Scale

| Label | Meaning |
| --- | --- |
| high | Direct evidence supports the finding with no material unresolved blocker. |
| medium | Evidence supports a plausible issue, but material runtime or reachability proof remains. |
| low | Evidence is incomplete and the item is retained only for explicit follow-up. |

<a id="finding-1"></a>

### [1] Bound total ODS row expansion across worksheets

| Field | Value |
| --- | --- |
| Severity | low |
| Confidence | high |
| Confidence rationale | Two independent static reviews and parent control-flow review confirm the same allocation path; no exhaustion payload was executed. |
| Category | Unbounded workbook semantic expansion |
| CWE | CWE-400, CWE-409 |
| Affected lines | src/core/table/ods.ts:108-112, src/core/table/ods.ts:153-158, src/core/table/formats.ts:229-236, src/core/excel.ts:72-79 |

#### Summary

A user opening an externally supplied ODS can exhaust the desktop worker's memory: many small sheets can each expand a nonblank row up to the per-sheet row limit. The retained workbook has no aggregate worksheet, row or cell budget. No remote service exposure, code execution or ledger corruption is established.

#### Root Cause

An accepted spreadsheet must not allocate unbounded working data through compact repetition metadata or the number of worksheets. Input-byte and per-sheet limits must also bound the whole workbook's materialized rows and cells. A user-selected ODS reaches ExcelEngine.open(), which calls readTableFile() with a cancellation callback. readTableFileRaw() accepts the ODS under the file-size limit, calls readOdsTables(), and only subsequently maps all returned matrices through buildSheet(). readOdsTables() recursively finds every table:table and appends readTable(item) to a shared tables array, without limiting table count or aggregate rows. readTable() interprets attacker-controlled table:number-rows-repeated and pushes a nonblank line up to LIMITS.maxRows times. Its guard only limits the current matrix. Consequently, thousands of tiny sheets can each allocate 250,000 matrix references before any workbook-wide validation. These arrays remain retained in tables. The synchronous expansion loops neither yield nor consult the cancellation callback.

**Supported ODS import** — `src/core/table/formats.ts:229-236`

Selected ODS bytes reach the semantic parser before buildSheet validates returned tables.

```
if (format === "ods") {
    const data = await fsp.readFile(file);
    if (data.length < 4 || data[0] !== 0x50 || data[1] !== 0x4b)
      throw new Error("Повреждённый ODS");
    const tables = await readOdsTables(data);
```

**Whole workbook retained** — `src/core/table/ods.ts:108-112`

Every worksheet is accumulated with no aggregate sheet or row budget.

```
const findTables = (items: Item[]) => {
    for (const item of items) {
      if ("table:table" in item) {
        tables.push(readTable(item));
        continue;
```

**Per-sheet repetition allocation** — `src/core/table/ods.ts:153-158`

Nonblank row repeats allocate references in each sheet; the guard only accounts for that matrix.

```
const repeatRows = Number(attrOf(row, "table:number-rows-repeated") ?? 1);
    const blank = !line.length;
    const times = blank ? 1 : Math.min(repeatRows, LIMITS.maxRows);
    for (let i = 0; i < times; i++) matrix.push(line);
    if (matrix.length > LIMITS.maxRows + 100)
      throw new Error(`Лимит: ${LIMITS.maxRows} строк данных`);
```

#### Validation

Validation outcomes are recorded below.

Validation method: Independent static source reviews, reconciled with parent review; no application execution or resource-exhaustion payload.

- **Status:** confirmed

**Supported ODS import** — `src/core/table/formats.ts:229-236`

Selected ODS bytes reach the semantic parser before buildSheet validates returned tables.

```
if (format === "ods") {
    const data = await fsp.readFile(file);
    if (data.length < 4 || data[0] !== 0x50 || data[1] !== 0x4b)
      throw new Error("Повреждённый ODS");
    const tables = await readOdsTables(data);
```

**Whole workbook retained** — `src/core/table/ods.ts:108-112`

Every worksheet is accumulated with no aggregate sheet or row budget.

```
const findTables = (items: Item[]) => {
    for (const item of items) {
      if ("table:table" in item) {
        tables.push(readTable(item));
        continue;
```

**Per-sheet repetition allocation** — `src/core/table/ods.ts:153-158`

Nonblank row repeats allocate references in each sheet; the guard only accounts for that matrix.

```
const repeatRows = Number(attrOf(row, "table:number-rows-repeated") ?? 1);
    const blank = !line.length;
    const times = blank ? 1 : Math.min(repeatRows, LIMITS.maxRows);
    for (let i = 0; i < times; i++) matrix.push(line);
    if (matrix.length > LIMITS.maxRows + 100)
      throw new Error(`Лимит: ${LIMITS.maxRows} строк данных`);
```

Assertions:
- All returned sheet matrices stay retained while later sheets are expanded.
- XML byte limits do not bound semantic row repetition across sheets.

Counterevidence and remaining uncertainty:
- The ZIP reader limits archive entries and declared expanded bytes, and also counts actual bytes while reading content.xml. These checks bound XML bytes, not the semantic multiplication performed by ODS row repetition.
- Individual sheets have a row guard, and blank repeated rows are reduced to one row. The proposed input uses nonblank repeated rows and keeps every sheet within its individual guard.
- buildSheet() checks column count, cell length and per-sheet data rows, but the large matrices already exist before it runs and it supplies no aggregate workbook budget.
- test/table-formats.test.ts:239-279 covers a single sheet, a small nonblank repeat, a large blank repeat, missing content.xml and non-ZIP input. The reviewed test bodies do not exercise many nonblank repeated sheets or a workbook-wide expansion budget.
- This conclusion is based on static control-flow and allocation analysis. No application code or exhaustion payload was executed.

Limitations:
- Actual memory exhaustion was not executed.
- Other eager spreadsheet formats merit separate aggregate-budget review.

#### Dataflow

A user-selected ODS reaches ExcelEngine.open(), which calls readTableFile() with a cancellation callback. -\> readTableFileRaw() accepts the ODS under the file-size limit, calls readOdsTables(), and only subsequently maps all returned matrices through buildSheet(). -\> readOdsTables() recursively finds every table:table and appends readTable(item) to a shared tables array, without limiting table count or aggregate rows. -\> readTable() interprets attacker-controlled table:number-rows-repeated and pushes a nonblank line up to LIMITS.maxRows times. Its guard only limits the current matrix. -\> Consequently, thousands of tiny sheets can each allocate 250,000 matrix references before any workbook-wide validation. These arrays remain retained in tables. The synchronous expansion loops neither yield nor consult the cancellation callback.

Attack steps:
- Supply compact nonblank repeated rows on many worksheets.
- The parser expands and retains each individually allowed matrix.
- Aggregate allocation exhausts the shared worker or prevents queued operations from progressing.

**Supported ODS import** — `src/core/table/formats.ts:229-236`

Selected ODS bytes reach the semantic parser before buildSheet validates returned tables.

```
if (format === "ods") {
    const data = await fsp.readFile(file);
    if (data.length < 4 || data[0] !== 0x50 || data[1] !== 0x4b)
      throw new Error("Повреждённый ODS");
    const tables = await readOdsTables(data);
```

**Whole workbook retained** — `src/core/table/ods.ts:108-112`

Every worksheet is accumulated with no aggregate sheet or row budget.

```
const findTables = (items: Item[]) => {
    for (const item of items) {
      if ("table:table" in item) {
        tables.push(readTable(item));
        continue;
```

**Per-sheet repetition allocation** — `src/core/table/ods.ts:153-158`

Nonblank row repeats allocate references in each sheet; the guard only accounts for that matrix.

```
const repeatRows = Number(attrOf(row, "table:number-rows-repeated") ?? 1);
    const blank = !line.length;
    const times = blank ? 1 : Math.min(repeatRows, LIMITS.maxRows);
    for (let i = 0; i < times; i++) matrix.push(line);
    if (matrix.length > LIMITS.maxRows + 100)
      throw new Error(`Лимит: ${LIMITS.maxRows} строк данных`);
```

#### Reachability

A supplier or other person who can provide an ODS workbook that a StoreFlow user opens through the supported Excel/table import flow. No access to the installation, live profile, database or credentials is required.

Preconditions:
- The user opens an attacker-supplied ODS through a supported table workflow.

Existing controls:
- The ZIP reader limits archive entries and declared expanded bytes, and also counts actual bytes while reading content.xml. These checks bound XML bytes, not the semantic multiplication performed by ODS row repetition.
- Individual sheets have a row guard, and blank repeated rows are reduced to one row. The proposed input uses nonblank repeated rows and keeps every sheet within its individual guard.
- buildSheet() checks column count, cell length and per-sheet data rows, but the large matrices already exist before it runs and it supplies no aggregate workbook budget.

#### Severity

**Low** — This is a local availability failure after a user explicitly opens a crafted workbook. Semantic expansion can stop the shared worker and close StoreFlow, but the attacker cannot select files or invoke this path remotely. Input byte limits and per-sheet checks narrow the attack, without bounding workbook-wide expansion.

Raise severity if an unattended import endpoint or demonstrated persistent business-data loss is established; lower it if an aggregate pre-allocation limit is enforced at every ODS entry point.

**Impact assessment:** A small valid ODS can exhaust worker memory or hold the worker busy, stopping inventory operations and closing the application when the worker reports an error. For example, 5,000 small tables with one nonblank row repeated 250,000 times require 1.25 billion retained matrix entries while satisfying every individual sheet's row guard. The XML can remain around a few megabytes, well below both the archive-content limit and assertSafeXml's structured-text limit. This is an availability issue; no arbitrary execution or permanent ledger corruption is claimed.

#### Remediation

Pass a shared expansion budget through readOdsTables() and readTable(). Before each allocation, validate finite positive integral repetition counts and reserve the resulting worksheet count, total materialized rows and total cells against conservative workbook-wide limits. Reject excess before calling matrix.push(), rather than relying on downstream buildSheet(). Add cancellation checks and periodic yielding during expansion. Add a bounded regression fixture containing several sheets whose individual counts are allowed but whose aggregate declared expansion exceeds the budget; verify rejection before large allocations.

Tests:
- Use bounded custom limits to reject combined expansion before allocation.
- Reject malformed repetition counts.
- Verify cancellation during repeated-row expansion.

## Reviewed Surfaces

| Surface | Risk Area | Outcome | Notes |
| --- | --- | --- | --- |
| ODS workbook semantic expansion | Availability | Needs follow-up | One unique confirmed candidate; independent evidence reconciled. Source is unchanged. |
| Privileged runtime, IPC, permissions, credentials, paths, update and licensing controls | Trust boundaries | Needs follow-up | Static complete-file reviews for 72 distinct files are listed in the baseline and parser artifacts. main.ts, service.ts and expressions were only selectively inspected; architecture mapping does not count as full audit. |
| Remaining repository inventory and live deployment | Coverage limitations | Needs follow-up | 3328 inventory files were not all individually audited. Remaining source, dependencies, live services, platform signing and clean-machine behavior remain outside completed security coverage. |

## Open Questions And Follow Up

- No live deployment, signing certificate or actual private issuer state was inspected.
- Add aggregate-budget review for other eager workbook parsers in a future focused pass.
- Focused security triage reviewed critical boundaries and ODS, not every one of 3328 inventory files. No absence-of-vulnerabilities claim for remaining inventory.
  - Follow-up prompt: Review deferred unit remaining-inventory-security-review and close its stated proof gap.
