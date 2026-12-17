---
name: tosibosi
description: Generates a team-level engineering quality report and PDF for a GitHub repository. Use when asked for a repo quality report, PR review metrics, code rework, change failure rate (CFR), or a quarterly engineering digest.
---

# Tosibosi

For “generate a quality report for this repository covering the last 90 days”, deliver a local PDF and a brief summary. Default to 90 days unless the user specifies another window.

## 1. Locate the two directories

- `SKILL_DIR` is the absolute directory containing this `SKILL.md` and [scripts/collectSignals.mjs](scripts/collectSignals.mjs). Resolve symlinks. If the scripts are missing, install the complete [repository](https://github.com/maxeozakh/tosibosi), not just this file. No package install is needed.
- `TARGET` is the user's original checkout (`git rev-parse --show-toplevel` before installation). Keep it as the working directory throughout. Never switch to the skill checkout to collect metrics. If the user has multiple projects and the target is unclear, ask which one.
- Use actual absolute paths for both variables in the commands below. Do not assume a particular agent's install directory.

## 2. Discover settings without editing the project

- Check Node 18+, Git and `gh repo view --json nameWithOwner,defaultBranchRef` from `TARGET`. Confirm it matches the requested repository. If access is missing, ask for `gh auth login`, never a token in chat.
- Read `quality-signals.config.json` if present. Otherwise no config file is required. Fetch the default branch with `git fetch origin <branch>` unless a different ref was requested. Check that the remote-tracking ref exists and the clone has enough history. Do not switch branches. Ask before deepening a shallow clone.
- If production settings are absent, inspect `.github/workflows/` on that branch. Only if one workflow clearly deploys to production on push, pass its filename and exact job display name via `QS_WORKFLOW_FILE` and `QS_DEPLOY_JOB_NAME` for this run. Never assume passing CI means a deployment. If unclear, skip that optional source; ask for clarification only if deployment metrics are required.
- Use Sentry only if configured for this target via environment or config. Do not read or print secrets. See [example settings](quality-signals.config.example.json) for optional overrides.

## 3. Generate the report

Run once. Substitute the requested period and destination. Choose a fresh filename if a PDF already exists.

```bash
cd "$TARGET"
node "$SKILL_DIR/scripts/collectSignals.mjs" --days 90 --pdf .quality-signals/report-90d.pdf
```

Use `--since YYYY-MM-DD --until YYYY-MM-DD` for explicit dates, `--ref` for a different local Git ref. Add `--json` only if structured output is needed. For a text-only request omit `--pdf`.

PDF export needs Chrome, Chromium, Edge or Brave. If discovery fails, set `CHROME_PATH` to an available browser binary and retry only the export with `node "$SKILL_DIR/scripts/exportPdf.mjs" .quality-signals/report-deck.html .quality-signals/report-90d.pdf`. If no browser exists, provide the generated HTML and explain how to finish.

## 4. Hand off

- Verify successful exit, a nonempty PDF, the repository and dates. Link the absolute output path. Do not commit or upload reports.
- Summarize team aggregates from the script only. Include counts and denominators; flag missing sources and errors. No individual rankings, invented numbers or LLM classifications.
- Change failure rate is a proxy, not confirmed failures: (revert PRs + distinct deployed releases with qualifying Sentry errors) / distinct verified deployment SHAs. Without Sentry, label it reverts only. `fix:` titles alone never count.