---
name: quality-signals
description: Collect deterministic repository quality signals (production deploys, reverts, 14-day git rework, PR size and review depth, optional Sentry prod release regressions) and compute rule-based hard-floor Change Failure Rate. Use when asked for a quality report, CFR baseline, rework metrics, or a PDF digest. Team-aggregate only.
disable-model-invocation: true
---

# Quality Signals

Install this skill by copying this folder to `~/.cursor/skills/quality-signals/` (merge `SKILL.md` and ensure `scripts/` from the [tosibosi](https://github.com/maxeozakh/tosibosi) toolkit are on disk or referenced by absolute path).

## Guardrails

- **Team aggregate only** — never output per-author or per-reviewer counts, rankings, or attributions.
- **Rule-based CFR only** — report hard-floor CFR from script output. Do not invent LLM-based “true CFR” unless the user explicitly asks for a separate qualitative triage outside this skill.
- Run Layer 1 scripts before summarizing; do not guess metrics.

## Hard-floor CFR

`(revert PR count + count of unique Sentry regression releases in window) / verified production deploy count`

Production deploys come from GitHub Actions: configured `workflowFile`, `defaultBranch`, and optional `deployJobName` job verification (see `quality-signals.config.json` in the target repo).

## Workflow

### 1. Configure the target repository

Copy `quality-signals.config.example.json` to `quality-signals.config.json` in the **target repo** and set branch, workflow file, deploy job name, path exclusions, and Sentry org/project as needed.

### 2. Sync and collect

Default window: `--days 30` (use `7`/`14` for short check-ins, `90` for quarterly).

```bash
git fetch origin main
node scripts/collectSignals.mjs --days 90 --json
```

Paths above assume `scripts/` from tosibosi are available (vendor copy, submodule, or absolute path). Optional flags: `--since`, `--until`, `--ref`, `--repo`.

### 3. Optional PDF deck

```bash
node scripts/collectSignals.mjs --days 90 --pdf report.pdf
```

Requires headless Chrome, Chromium, Edge, or Brave (`CHROME_PATH` overrides detection).

### 4. Optional Sentry

Set `SENTRY_AUTH_TOKEN` and `sentry.org` / `sentry.project` in config (or env). If `sentry.status` is `not_configured`, hard-floor CFR uses reverts and deploy count only.

### 5. Present results

Use markdown from the script (default stdout) or JSON fields:

- `hardFloorCfr`, `deploys`, `prSummary`, `rework`, `sentry`
- Candidate `fix:` PRs in `prSummary.fixCandidates` are for human triage — **not** counted in hard-floor CFR unless they are revert PRs.

## Requirements

- `git`, `gh` (authenticated for the target repo)
- Node 18+
- Optional: Sentry token + org/project
- Optional: Chromium-based browser for `--pdf`