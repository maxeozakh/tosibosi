# Tosibosi

Ask your coding agent in the **repository you want to analyze**:

> Install https://github.com/maxeozakh/tosibosi and generate a quality report for this repository covering the last 90 days.

You get a local PDF covering PR size, review speed, feedback, reverts, fix titles and 14-day code rework. Deployment and Sentry data are optional. Scripts calculate the metrics, not an LLM. No individual rankings.

## Install and run (for agents and humans)

The repository root is **one complete Agent Skill**. Keep the original project as the working directory. Use your client's installer for the repository root, or clone the whole repo into **one** personal skill directory:

```bash
# Choose the line for your client:
gh repo clone maxeozakh/tosibosi "$HOME/.cursor/skills/tosibosi" -- --depth 1
gh repo clone maxeozakh/tosibosi "$HOME/.claude/skills/tosibosi" -- --depth 1
gh repo clone maxeozakh/tosibosi "$HOME/.agents/skills/tosibosi" -- --depth 1  # Codex
```

If already installed, reuse it. Do not copy `SKILL.md` alone. Other clients can use any directory containing the full checkout. **Read [SKILL.md](SKILL.md) from the installed directory now and follow it** to finish the request, even if automatic discovery requires restarting your client.

Requires Node 18+, Git, `gh` signed in with access to the target GitHub repository, and Chrome, Chromium, Edge or Brave for PDF export. No package installation, project edits or configuration file needed for the base report.

To run manually, from the target checkout:

```bash
SKILL_DIR="$HOME/.cursor/skills/tosibosi"  # adjust for your install
git fetch origin
node "$SKILL_DIR/scripts/collectSignals.mjs" --days 90 --pdf .quality-signals/report-90d.pdf
```

The CLI detects the GitHub repository and its default branch. The PDF and `report-deck.html` are local artifacts in `.quality-signals/`. Keep them out of commits. Set `CHROME_PATH` if your browser isn't detected.

## Optional sources and settings

The agent looks for an unambiguous production deployment job. For manual runs, set `QS_WORKFLOW_FILE` and `QS_DEPLOY_JOB_NAME` to the workflow filename and exact job display name. For Sentry, export `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT` for the intended project. No `.env` files are loaded.

Estimated change failure rate (CFR) = (revert PRs + distinct deployed releases with qualifying Sentry errors) / distinct verified production deployment SHAs. This proxy can double-count a release. Without Sentry, only reverts contribute. Without verified deployments, CFR is unavailable.

To persist overrides, use any subset of [these settings](quality-signals.config.example.json) in `quality-signals.config.json` in the target checkout. Environment variables take precedence.

| Area | Keys | Env overrides |
| --- | --- | --- |
| Git | `defaultRef`, `reworkWindowDays`, `areaSegmentDepth` | `QS_GIT_REF` |
| GitHub Actions | `defaultBranch`, `workflowFile`, `deployJobName`, `verifyDeployJob` | `QS_GITHUB_BRANCH`, `QS_WORKFLOW_FILE`, `QS_DEPLOY_JOB_NAME`, `QS_VERIFY_DEPLOY_JOB` |
| PR heuristics | `fastApprovalSeconds` (default 300), ticket regex | `QS_FAST_APPROVAL_SECONDS`, `QS_TICKET_PATTERN` |
| Paths | `pathExclusions` | — |
| Sentry | `org`, `project`, `environment`, `issueSearchQuery` | `SENTRY_*`, `QS_SENTRY_ENV` |

## CLI

```text
node "$SKILL_DIR/scripts/collectSignals.mjs" [--days N] [--since YYYY-MM-DD] [--until YYYY-MM-DD]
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
- Only successful push runs with a successful matching production job count as verified. Above `deployJobVerifyRunLimit` (default 40 successful runs), verification is skipped. Raise the limit to allow additional GitHub requests. With `verifyDeployJob: false`, workflow-only counts are not used for CFR.

## License

MIT — see [LICENSE](LICENSE).