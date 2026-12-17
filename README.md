# tosibosi — quality signals toolkit

Portable, deterministic engineering quality signals for a Git repository: production deploy counts, revert PRs, optional Sentry release regressions, 14-day first-parent git rework, and team-aggregate PR size / review-depth metrics.

CFR is **rule-based only** (hard floor): `(reverts + unique Sentry regression releases) / verified production deploys`. No LLM estimation is built in.

## Quick start

1. Install Node 18+ and clone this repo (or copy `scripts/` into your project).
2. Install the Cursor skill (optional):

   ```bash
   mkdir -p ~/.cursor/skills/quality-signals
   cp -R skill/* ~/.cursor/skills/quality-signals/
   ```

3. In the **target repository** you want to measure, copy and edit config:

   ```bash
   cp /path/to/tosibosi/quality-signals.config.example.json quality-signals.config.json
   ```

4. Authenticate GitHub CLI (`gh auth login`) and ensure `git` / `gh` work in that repo.
5. Run from the target repo (adjust path to these scripts):

   ```bash
   git fetch origin main
   node /path/to/tosibosi/scripts/collectSignals.mjs --days 90 --json
   node /path/to/tosibosi/scripts/collectSignals.mjs --days 90 --pdf report.pdf
   ```

Optional Sentry: set `SENTRY_AUTH_TOKEN`, plus `sentry.org` / `sentry.project` in config or `SENTRY_ORG` / `SENTRY_PROJECT` in the environment.

## Configuration

See `quality-signals.config.example.json`. Important fields:

| Area | Keys | Env overrides |
| --- | --- | --- |
| Git | `defaultRef`, `reworkWindowDays`, `areaSegmentDepth` | `QS_GIT_REF` |
| GitHub Actions | `defaultBranch`, `workflowFile`, `deployJobName`, `verifyDeployJob` | `QS_GITHUB_BRANCH`, `QS_WORKFLOW_FILE`, `QS_DEPLOY_JOB_NAME`, `QS_VERIFY_DEPLOY_JOB` |
| PR heuristics | `fastApprovalSeconds` (default 300), ticket regex | `QS_FAST_APPROVAL_SECONDS`, `QS_TICKET_PATTERN` |
| Paths | `pathExclusions` | — |
| Sentry | `org`, `project`, `environment`, `issueSearchQuery` | `SENTRY_*`, `QS_SENTRY_ENV` |

## CLI

```text
node scripts/collectSignals.mjs [--days N] [--since YYYY-MM-DD] [--until YYYY-MM-DD]
  [--ref origin/main] [--repo owner/name] [--json] [--pdf FILE]
```

`--pdf` renders a black/violet slide deck via headless Chrome (`exportPdf.mjs`) and writes one slide per page.

## Tests

```bash
pnpm install
pnpm test
```

Vitest uses synthetic fixtures only (no live GitHub or Sentry calls).

## Guardrails

- Metrics are **team / repo aggregates** only — never per-author or per-reviewer rankings.
- Deploy SHA verification runs only when `verifyDeployJob` is true and the workflow run count is within `deployJobVerifyRunLimit`; otherwise deploy count falls back to successful workflow runs on the configured branch.

## License

MIT — see [LICENSE](LICENSE).