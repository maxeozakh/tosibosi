import { describe, expect, it } from 'vitest'

import { computeHardFloorCfr, formatMarkdownReport, parseArgs } from './collectSignals.mjs'
import { buildSlides, renderDeckHtml } from './renderDeck.mjs'
import { findChrome } from './exportPdf.mjs'

const buildReport = (overrides = {}) => ({
  repo: 'acme/web-app',
  window: { days: 30, sinceDateStr: '2026-11-14', untilDateStr: '2026-12-14', ref: 'origin/main' },
  deploys: { count: 20, method: 'verified-job:Deploy', workflowFile: 'deploy.yml', branch: 'main' },
  hardFloorCfr: { failedDeployCount: 1, prodDeployCount: 20, ratePct: 5, formula: 'test' },
  sentry: {
    status: 'not_configured',
    totalFirstPartyIssues: 0,
    regressionIssueCount: 0,
    affectedReleases: [],
    appRuntimeIssues: [],
  },
  rework: {
    windowDays: 14,
    matureCohort: { addedLines: 100, reworkedLines: 12, reworkRatePct: 12 },
    allCommits: { addedLines: 200, reworkedLines: 20, reworkRatePct: 10 },
    topReworkedAreas: [{ area: 'src/features/chat', reworkedLines: 15 }],
  },
  prSummary: {
    totalMergedPrs: 10,
    medianCodeLoc: 180,
    p90CodeLoc: 720,
    medianReadyToApprovalMin: 25,
    xl1000Count: 1,
    xl1000FastUnder5mCount: 0,
    large500Count: 2,
    large500ZeroFeedbackCount: 1,
    large500ZeroFeedbackPct: 50,
    revertCount: 1,
    fixCandidateCount: 1,
    rawFixRatioPct: 10,
    reverts: [{ number: 50, title: 'Revert "feat: auth"', url: 'https://example.com/50', mergedAt: '2026-12-01T10:00:00Z' }],
    fixCandidates: [
      {
        number: 51,
        title: 'fix(app): Safari crash',
        url: 'https://example.com/51',
        mergedAt: '2026-12-02T10:00:00Z',
        codeLoc: 18,
        tickets: ['PROJ-1290'],
      },
    ],
  },
  configSnapshot: { github: { deployJobName: 'Deploy', workflowFile: 'deploy.yml', defaultBranch: 'main', fastApprovalSeconds: 300 } },
  ...overrides,
})

describe('parseArgs', () => {
  it('defaults to 90 inclusive UTC calendar dates, including today', () => {
    const parsed = parseArgs([], new Date('2026-12-17T12:00:00Z'))
    expect(parsed.sinceIso).toBe('2026-09-19T00:00:00.000Z')
    expect(parsed.untilDateStr).toBe('2026-12-17')
  })

  it('parses pdf output path', () => {
    const parsed = parseArgs(['--days', '90', '--pdf', 'report.pdf'], new Date('2026-12-14T12:00:00Z'))

    expect(parsed.pdf).toBe('report.pdf')
    expect(parsed.days).toBe(90)
  })
})

describe('computeHardFloorCfr', () => {
  it('combines reverts and Sentry releases', () => {
    expect(computeHardFloorCfr(1, 2, 20)).toEqual({
      failedDeployCount: 3,
      prodDeployCount: 20,
      ratePct: 15,
      formula: '(reverts + unique Sentry regression releases) / verified production deploys',
    })
  })
})

describe('formatMarkdownReport', () => {
  it('includes rule-based CFR section', () => {
    const markdown = formatMarkdownReport(buildReport(), { github: { deployJobName: 'Deploy', workflowFile: 'deploy.yml', defaultBranch: 'main' } })

    expect(markdown).toContain('Stability signals (rule-based, no LLM)')
    expect(markdown).toContain('5% (1/20, reverts only)')
    expect(markdown).toContain('[PROJ-1290]')
  })
})

describe('renderDeckHtml', () => {
  it('labels the proxy when only reverts are available', () => {
    const html = renderDeckHtml(buildReport())
    expect(html).toContain('Data sources')
    expect(html).toContain('Reverts only; no Sentry data')
    expect(html).not.toContain('data-slide="sentry"')
    expect(html).toContain('data-slide="formulas"')
  })

  it('keeps the base report when deployment data is unavailable', () => {
    const slides = buildSlides(buildReport({ deploys: { count: null, method: 'no workflow' } }))
    expect(slides).toContain('Deployments and CFR unavailable: no workflow')
    expect(slides).not.toContain('data-slide="deploys"')
    expect(slides).not.toContain('data-slide="cfr"')
    expect(slides).toContain('data-slide="review-depth"')
    expect(slides).toContain('data-slide="rework-mature"')
  })
})

describe('findChrome', () => {
  it('returns a string path or null without throwing', () => {
    const chrome = findChrome()

    expect(chrome === null || typeof chrome === 'string').toBe(true)
  })
})