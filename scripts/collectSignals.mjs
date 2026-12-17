import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadConfig } from './config.mjs'
import { exportPdfFromHtmlFile } from './exportPdf.mjs'
import { collectGithubSignals, resolveTarget } from './githubSignals.mjs'
import { collectGitRework } from './gitRework.mjs'
import { renderDeckHtml } from './renderDeck.mjs'
import { fetchSentryReleaseRegressions } from './sentrySignals.mjs'

const DEFAULT_DAYS = 90
const MS_PER_DAY = 86_400_000

const toPct = (num, den) => (den > 0 ? Number(((num / den) * 100).toFixed(1)) : 0)

export const parseArgs = (argv, now = new Date(), config = loadConfig()) => {
  const args = {
    days: DEFAULT_DAYS,
    since: null,
    until: null,
    ref: config.git.defaultRef,
    repo: null,
    json: false,
    pdf: null,
  }

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    const next = argv[i + 1]

    if (token === '--days' && next) {
      args.days = Number(next)
      i += 1
    } else if (token === '--since' && next) {
      args.since = next
      i += 1
    } else if (token === '--until' && next) {
      args.until = next
      i += 1
    } else if (token === '--ref' && next) {
      args.ref = next
      i += 1
    } else if (token === '--repo' && next) {
      args.repo = next
      i += 1
    } else if (token === '--json') {
      args.json = true
    } else if (token === '--pdf' && next) {
      args.pdf = next
      i += 1
    }
  }

  if (!Number.isInteger(args.days) || args.days < 1) {
    throw new Error('--days must be a positive integer')
  }
  const untilDate = args.until ? new Date(`${args.until}T23:59:59Z`) : now
  const sinceDate = args.since
    ? new Date(`${args.since}T00:00:00Z`)
    : new Date(untilDate.getTime() - (args.days - 1) * MS_PER_DAY)
  sinceDate.setUTCHours(0, 0, 0, 0)

  return {
    ...args,
    sinceDateStr: sinceDate.toISOString().slice(0, 10),
    untilDateStr: untilDate.toISOString().slice(0, 10),
    sinceIso: sinceDate.toISOString(),
    untilIso: untilDate.toISOString(),
  }
}

export const computeHardFloorCfr = (revertCount, sentryAffectedReleaseCount, prodDeployCount) => {
  const failedDeployCount = revertCount + sentryAffectedReleaseCount

  return {
    failedDeployCount,
    prodDeployCount,
    ratePct: prodDeployCount > 0 ? toPct(failedDeployCount, prodDeployCount) : null,
    formula: '(reverts + unique Sentry regression releases) / verified production deploys',
  }
}

export const formatMarkdownReport = (report, config) => {
  const { window, deploys, prSummary, rework, sentry, hardFloorCfr } = report
  const deployJobLabel = config?.github?.deployJobName ?? 'not configured'
  const reworkRate = rework.matureCohort?.reworkRatePct
  const reworkSummary = reworkRate == null
    ? rework.error ?? 'n/a (no mature lines)'
    : `${reworkRate}% mature (${rework.matureCohort.reworkedLines}/${rework.matureCohort.addedLines} lines)`
  const cfrSummary = hardFloorCfr.ratePct === null
    ? 'n/a'
    : `${hardFloorCfr.ratePct}% (${hardFloorCfr.failedDeployCount}/${deploys.count}, ${sentry.status === 'connected' ? 'reverts + Sentry' : 'reverts only'})`
  const sentryLine =
    sentry.status === 'connected'
      ? `${sentry.affectedReleases.length} releases (${sentry.regressionIssueCount} new app-runtime issues; ${sentry.totalFirstPartyIssues} filtered prod issues)`
      : `${sentry.status}${sentry.error ? ` (${sentry.error})` : sentry.note ? ` (${sentry.note})` : ''}`

  const lines = [
    `# Quality Signals (${window.sinceDateStr} → ${window.untilDateStr})`,
    `Repository: \`${report.repo}\` · Ref: \`${window.ref}\``,
    '',
    '## Stability signals (rule-based, no LLM)',
    `- **${deploys.verified === false && deploys.count !== null ? 'Workflow SHAs' : 'Production deploys'}:** ${deploys.count ?? 'n/a'} (${deploys.method})`,
    `- **Reverts:** ${prSummary.revertCount}`,
    `- **Sentry prod release regressions:** ${sentryLine}`,
    `- **Estimated CFR:** ${cfrSummary}`,
    ...(deploys.workflowFile ? [`- **Deploy verification:** workflow \`${deploys.workflowFile}\`, branch \`${deploys.branch}\`, job \`${deployJobLabel}\``] : []),
    `- **${rework.windowDays ?? 14}-day git rework:** ${reworkSummary}`,
    '',
    '## PR Size & Review Depth (team aggregate)',
    `- **Merged PRs:** ${prSummary.totalMergedPrs} (median **${prSummary.medianCodeLoc ?? 'n/a'}** code LOC, p90 **${prSummary.p90CodeLoc ?? 'n/a'}**)`,
    `- **Median ready → first approval:** ${prSummary.medianReadyToApprovalMin ?? 'n/a'} min`,
    `- **1k+ LOC approved <5m:** ${prSummary.xl1000FastUnder5mCount} / ${prSummary.xl1000Count}`,
    `- **500+ LOC merged with no human feedback:** ${prSummary.large500ZeroFeedbackCount} / ${prSummary.large500Count} (${prSummary.large500ZeroFeedbackPct}%)`,
    `- **Raw \`fix:\` PR ratio:** ${prSummary.fixCandidateCount} / ${prSummary.totalMergedPrs} (${prSummary.rawFixRatioPct}%)`,
  ]

  if (sentry.status === 'connected' && sentry.appRuntimeIssues.length > 0) {
    lines.push('', `## Sentry app-runtime issues (${sentry.appRuntimeIssues.length})`)
    for (const issue of sentry.appRuntimeIssues) {
      const rel = issue.firstRelease ? issue.firstRelease.slice(0, 7) : 'unknown'
      const tag = issue.introducedInWindow ? `NEW in release \`${rel}\`` : `firstRelease \`${rel}\``
      lines.push(
        `- [${issue.id}](${issue.permalink}) (${issue.users} users, ${issue.events} events · ${tag}) ${issue.title}`,
      )
    }
  }

  if (rework.topReworkedAreas?.length > 0) {
    lines.push('', `## Top ${rework.windowDays ?? 14}-day rework areas`)
    for (const item of rework.topReworkedAreas) {
      lines.push(`- \`${item.area}\`: ${item.reworkedLines} lines`)
    }
  }

  if (prSummary.reverts.length > 0) {
    lines.push('', '## Reverts')
    for (const rev of prSummary.reverts) {
      lines.push(`- [#${rev.number}](${rev.url}) (${rev.mergedAt.slice(0, 10)}) ${rev.title}`)
    }
  }

  lines.push('', `## Candidate \`fix:\` PRs (${prSummary.fixCandidates.length})`)
  for (const candidate of prSummary.fixCandidates) {
    const tickets = candidate.tickets.length > 0 ? ` [${candidate.tickets.join(', ')}]` : ''
    lines.push(
      `- [#${candidate.number}](${candidate.url}) (${candidate.mergedAt.slice(0, 10)}, ${candidate.codeLoc} LOC)${tickets} ${candidate.title}`,
    )
  }

  return lines.join('\n')
}

export const collectSignals = async (argv = process.argv.slice(2), cwd = process.cwd()) => {
  const config = loadConfig(cwd)
  const options = parseArgs(argv, new Date(), config)
  const { repo, branch, ref } = resolveTarget(cwd, options, config)
  config.github.defaultBranch = branch
  const { prSummary, deploys } = collectGithubSignals({
    repo,
    sinceDateStr: options.sinceDateStr,
    untilDateStr: options.untilDateStr,
    cwd,
    config,
  })
  const rework = collectGitRework({
    ref,
    sinceIso: options.sinceIso,
    untilIso: options.untilIso,
    cwd,
    config,
  })
  const sentry = deploys.verified
    ? await fetchSentryReleaseRegressions({
        deployedShas: deploys.deployedShas,
        sinceIso: options.sinceIso,
        untilIso: options.untilIso,
        sentryConfig: config.sentry,
      })
    : { status: 'skipped', note: 'No verified deployment data', affectedReleases: [] }

  return {
    repo,
    window: {
      days: options.days,
      sinceDateStr: options.sinceDateStr,
      untilDateStr: options.untilDateStr,
      ref,
    },
    deploys: {
      count: deploys.count,
      verified: deploys.verified,
      method: deploys.method,
      workflowFile: deploys.workflowFile,
      branch: deploys.branch,
    },
    hardFloorCfr: computeHardFloorCfr(
      prSummary.revertCount,
      sentry.affectedReleases.length,
      deploys.verified ? deploys.count : null,
    ),
    sentry,
    rework,
    prSummary,
    configSnapshot: {
      github: {
        deployJobName: config.github.deployJobName,
        workflowFile: config.github.workflowFile,
        defaultBranch: config.github.defaultBranch,
        fastApprovalSeconds: config.github.fastApprovalSeconds,
      },
    },
  }
}

const writePdfReport = async (report, pdfPath, cwd) => {
  const outDir = path.join(cwd, '.quality-signals')
  mkdirSync(outDir, { recursive: true })
  const htmlPath = path.join(outDir, 'report-deck.html')
  writeFileSync(htmlPath, renderDeckHtml(report), 'utf8')
  const output = path.resolve(cwd, pdfPath)
  mkdirSync(path.dirname(output), { recursive: true })
  await exportPdfFromHtmlFile(htmlPath, output)
}

if (existsSync(process.argv[1]) && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const cwd = process.cwd()
  const config = loadConfig(cwd)
  const options = parseArgs(process.argv.slice(2), new Date(), config)

  collectSignals(process.argv.slice(2), cwd)
    .then(async (report) => {
      if (options.json) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
      } else {
        process.stdout.write(`${formatMarkdownReport(report, config)}\n`)
      }

      if (options.pdf) {
        await writePdfReport(report, options.pdf, cwd)
        process.stderr.write(`Wrote PDF: ${path.resolve(cwd, options.pdf)}\n`)
      }
    })
    .catch((error) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
      process.exitCode = 1
    })
}