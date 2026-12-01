# Security

Checksum hashes, verifies and encodes **in the browser**. It has no POST routes, no JSON-RPC methods, no tables and no
settings; the server renders one GET page and checks access to an attachment before giving the page core's own
download URL.

## Reporting

Report vulnerabilities privately to the maintainer through GitHub's security advisories on
`carmelosantana/kanboard-checksum`.

## Security review gates

### v1.0.0 — 2026-12-01

- **Review:** codex-security (requested `gpt-5.6-sol` + `daybreak_blue`; served model `gpt-5.6-sol`), read-only, on
  `build/v1` at `a515ae8`. Verdict: no critical, high or medium findings.
- **Findings:**

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | Low | Malformed algorithm labels (`s-ha256:`, `-sha256:`) were accepted as labels in the verify parser | Fixed in `232b943` with a canonical label map and table-driven tests |
| 2 | Low | A stray core `task_id` query parameter lets Kanboard's project middleware answer 403 for an existing but inaccessible task, versus "Page not found" for an unknown one | Accepted: core middleware runs before any plugin controller and gives the same answer on every core route that takes `task_id`; it reveals nothing about attachments. Checksum never emits `task_id` |

- **Clean areas (per the review):** attachment authorization and IDOR, XSS, data leaving the page, worker URL
  handling, CSP and asset loading, Harbor action wiring, server DoS, verify and hash correctness.
- **Local pentest:** done on a throwaway stack (kept out of the repo). Unknown and no-access answers are identical;
  hostile file names render as text; no inline script; the only request Checksum's JS makes is the attachment GET.
