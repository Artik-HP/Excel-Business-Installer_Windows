# Security Review: Excel-Business-Installer_Windows

## Scope

Static source review during StoreFlow modernization

- Scan mode: repository
- Target kind: git_worktree
- Target ID: target_sha256_1246feafa4d5f508b545202f67c50a0b51f4122be45c94c9674958b916de12a0
- Revision: aaea811a0ef300618a58d4b9f08243b99876df95
- Snapshot digest: codex-security-snapshot/v1:sha256:761087e05cfe48ddc7ab0b37b10ff3dfe992c7de12ab1067394588d728a34250
- Inventory strategy: repository
- Included paths: .
- Excluded paths: none

Limitations and exclusions:
- The independent baseline stopped at the account usage limit before delivering complete coverage.
- The worktree changed during implementation; this scan is partial and does not certify all final source files.
- Live profiles, production infrastructure, installed upgrade and code signing were not tested.
- Excluded local-work/profiles/\*\*: Live profiles and databases were excluded from testing.
- Excluded local-work/\*\*: Live user profiles and historical builds are not read for security testing.

### Scan Summary

| Field | Value |
| --- | --- |
| Scan outcome | completed |
| Reportable findings | 0 |
| Severity mix | none |
| Confidence mix | none |
| Coverage | partial |
| Validation mode | not recorded |

Canonical artifacts: `scan-manifest.json`, `findings.json`, and `coverage.json`. This report is a deterministic projection of those files.

## Threat Model

StoreFlow is a local Windows Electron business application. Sandboxed React renderer uses preload IPC; main brokers file dialogs, credentials and network, a worker owns SQLite and business execution. Source snapshot is aaea811 plus existing uncommitted 5.3.0 work. New modernization modules are under active development and require a later review.

### Assets

- Inventory and money ledger integrity, immutable posted documents and original Excel files
- API credentials encrypted with Electron safeStorage, local user roles, license signing authority

### Trust Boundaries

- Renderer to main: actions are validated and session/capability checks apply; src/main.ts:957, src/shared/permissions.ts:93, src/preload.ts:31
- Main to worker: serialized actions and internal authority metadata; src/core/worker.ts:25
- Imported files to parsers: dropped paths are local and type constrained; src/core/table/paths.ts:17
- Network credentials remain in main-only encrypted integration store; src/core/integrations/store.ts:159
- Public-key-only client licensing and protected administrative signing are requirements from user context; existing client license checks are under src/core/licensing.ts.

### Attacker Capabilities

- A file supplier can control workbook contents and filenames. It does not control the local Windows account or signing key.
- A renderer compromise can attempt IPC actions but should not obtain filesystem, shell or unrestricted SQL access.
- External API endpoints can return malformed responses or redirects; operator explicitly configures integrations.

### Security Objectives

- Preserve original files and validate then confirm all inventory mutations.
- Keep privileged tokens and signing keys out of renderer, exports, diagnostics and Windows package.
- Verify backups and downloaded installers before restoration or execution.

### Assumptions

- No SECURITY.md was found with repository source search.
- Review is static and offline; no live credential use or production probes.
- Dedicated baseline/architecture reviewer could not start while the four session slots were occupied; parent performs focused review sequentially.
- User-owned Windows account has access to its own data; same-user tampering alone does not imply privilege escalation.

## Findings

### No findings

No reportable findings survived the canonical discovery, validation, and reportability gates.

## Reviewed Surfaces

| Surface | Risk Area | Outcome | Notes |
| --- | --- | --- | --- |
| Public license trial registration | not recorded | No issue found | A worker identified unbounded public enrollment. Parent validated server/license-manager/engine.mjs trial/commit and added persistent hourly and total trial limits plus bounded audit retention. Three new regression tests verify restart persistence, paid-license availability and retention. No unresolved finding is asserted for the fixed implementation. |
| Electron IPC and network boundary | not recorded | No issue found | Inspected sender/frame checks, strict action schemas, role mapping, preload isolation, bounded connector HTTP and trusted main license transport. Read-only source review plus regression tests; this is not a completed review of every caller. |
| Repository-wide independent audit | not recorded | Needs follow-up | Independent worker returned one candidate and then stopped at usage limit; no complete fully_reviewed_files set was delivered. Full independent coverage of parsers, all business modules and final deployment remains outstanding. |

## Open Questions And Follow Up

- Validate real server HTTPS deployment, signing certificate and administrator backup/recovery on an isolated host.
- Moderate minimatch advisories remain in transitive runtime and build dependencies; forced major overrides were not applied.
- New licensing server, connector and backup modules are being implemented; their final source requires review before release.
- Complete an independent static security review of the final committed worktree after modernization, including all parsers, platform/startup variants and deployment configurations.
  - Follow-up prompt: Review deferred unit deferred-a6a00827999a141b and close its stated proof gap.
