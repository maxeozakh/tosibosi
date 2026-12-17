const esc = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

const fmtPct = (value) => (value === null || value === undefined ? 'n/a' : `${value}%`)

const slide = (id, inner) => `<section class="slide" data-slide="${esc(id)}">${inner}</section>`

export const buildSlides = (report) => {
  const { window, deploys, hardFloorCfr, prSummary, rework, sentry } = report
  const daysLabel = window.sinceDateStr === window.untilDateStr ? window.sinceDateStr : `${window.sinceDateStr} – ${window.untilDateStr}`
  const fastMin = Math.round((report.configSnapshot?.github?.fastApprovalSeconds ?? 300) / 60)
  const hasSentry = sentry.status === 'connected'
  const hasDeploys = deploys.count != null && deploys.verified !== false
  const reworkDays = rework.windowDays ?? 14
  const sourceNote = [
    rework.error && 'Git history unavailable',
    !hasDeploys && `Deployments and CFR unavailable: ${deploys.method}`,
    !hasSentry && `Sentry: ${sentry.status.replaceAll('_', ' ')}`,
  ].filter(Boolean).join(' · ')

  const slides = []

  slides.push(
    slide(
      'title',
      `<h1>Quality<br>signals</h1><p>${esc(report.repo)}<br>${esc(daysLabel)}</p>`,
    ),
  )

  slides.push(
    slide(
      'sources',
      `<h2>Data sources</h2><div class="pipeline"><svg viewBox="0 0 920 200" role="img" aria-label="Repository data processed by local scripts"><path d="M220 100 H370 M550 100 H700"/><text x="110" y="108" class="number">Git + GitHub${hasSentry ? ' + Sentry' : ''}</text><text x="460" y="108" class="number">Local scripts</text><text x="810" y="108" class="number">Team report</text></svg><p class="summary">Computed from repository data. No individual scores or AI classification.</p><p class="muted">${esc(sourceNote)}</p></div>`,
    ),
  )

  if (hasDeploys && hardFloorCfr.ratePct != null) {
    slides.push(
      slide(
        'cfr',
        `<strong>${esc(fmtPct(hardFloorCfr.ratePct))}</strong><h2>Estimated change failure rate (CFR)</h2><p>${esc(hardFloorCfr.failedDeployCount)} signals / ${esc(deploys.count)} production deploys<br>${hasSentry ? 'Reverts + distinct releases with runtime errors' : 'Reverts only; no Sentry data'} · not confirmed failures</p>`,
      ),
    )
  }

  if (hasDeploys) {
    slides.push(
      slide(
        'deploys',
        `<strong>${esc(deploys.count)}</strong><h2>Production deploys</h2><p>Method: <b>${esc(deploys.method)}</b><br>Workflow <code>${esc(deploys.workflowFile)}</code> · branch <code>${esc(deploys.branch)}</code></p>`,
      ),
    )
  }

  slides.push(
    slide(
      'reverts',
      `<strong>${esc(prSummary.revertCount)}</strong><h2>Revert PRs</h2><p>Merged PRs with titles starting with “Revert”</p>`,
    ),
  )

  if (hasSentry) {
    slides.push(
      slide('sentry', `<strong>${esc(sentry.affectedReleases.length)}</strong><h2>Releases with new runtime errors</h2><p>${esc(sentry.regressionIssueCount)} qualifying issues in Sentry · ${esc(sentry.org)}/${esc(sentry.project)}</p>`),
    )
  }

  slides.push(
    slide(
      'rework-mature',
      `<strong>${esc(fmtPct(rework.matureCohort?.reworkRatePct))}</strong><h2>${esc(reworkDays)}-day Git rework</h2><p>${rework.error ? 'Git history unavailable' : `${esc(rework.matureCohort.reworkedLines)} / ${esc(rework.matureCohort.addedLines)} lines with a full observation window`}</p>`,
    ),
  )

  slides.push(
    slide(
      'pr-size',
      `<strong>${esc(prSummary.medianCodeLoc ?? '—')}<b>LOC</b></strong><h2>Median lines changed per PR</h2><p>90th percentile: ${esc(prSummary.p90CodeLoc ?? 'n/a')} lines · ${esc(prSummary.totalMergedPrs)} merged PRs</p>`,
    ),
  )

  if (prSummary.medianReadyToApprovalMin != null) {
    slides.push(slide('approval', `<strong>${esc(prSummary.medianReadyToApprovalMin)}<b>min</b></strong><h2>Median time to first human approval</h2><p>From ready for review, or PR creation when no ready event was recorded</p>`))
  }

  slides.push(
    slide(
      'review-depth',
      `<strong>${prSummary.large500Count ? esc(fmtPct(prSummary.large500ZeroFeedbackPct)) : 'n/a'}</strong><h2>Large PRs with no human feedback</h2><p>${esc(prSummary.large500ZeroFeedbackCount)} / ${esc(prSummary.large500Count)} PRs ≥500 LOC<br>${esc(prSummary.xl1000FastUnder5mCount)} / ${esc(prSummary.xl1000Count)} PRs ≥1k LOC approved in under ${fastMin} min</p>`,
    ),
  )

  slides.push(
    slide(
      'fix-ratio',
      `<strong>${prSummary.totalMergedPrs ? esc(fmtPct(prSummary.rawFixRatioPct)) : 'n/a'}</strong><h2>PRs with fix or hotfix titles</h2><p>${esc(prSummary.fixCandidateCount)} / ${esc(prSummary.totalMergedPrs)} merged PRs · not counted in estimated CFR</p>`,
    ),
  )

  if (rework.topReworkedAreas?.length) {
    const areas = rework.topReworkedAreas.map((a) => `<li><code>${esc(a.area)}</code> — ${esc(a.reworkedLines)} lines</li>`).join('')
    slides.push(slide('areas', `<h2>Top rework areas</h2><ul class="areas">${areas}</ul>`))
  }

  slides.push(
    slide(
      'formulas',
      `<h2>How to read the numbers</h2><p><b>Rework</b> = lines removed or replaced within ${esc(reworkDays)} days / added lines old enough to observe for ${esc(reworkDays)} days.</p><p><b>Approval time</b> = first human approval − last ready-for-review event before it, or creation if none.</p><p><b>Feedback</b> includes non-author human comments, inline review comments, change requests and review summaries longer than 15 characters.</p>`,
    ),
  )

  return slides.join('\n')
}

export const renderDeckHtml = (report) => {
  const slides = buildSlides(report)
  const title = `Quality signals — ${report.repo}`

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <style>
    @page { size: 16in 9in; margin: 0 }
    * { box-sizing: border-box; overflow-wrap: anywhere }
    body, h1, h2, p, ul { margin: 0 }
    body {
      --paper: #000;
      --ink: #fff;
      --accent: #a581ff;
      --muted: rgb(255 255 255 / 0.55);
      background: var(--paper);
      color: var(--ink);
      font-family: "Helvetica Neue", Helvetica, Arial, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
  .deck { padding: 0 }
  .slide {
      min-height: 100vh;
      display: grid;
      align-content: center;
      place-items: center;
      text-align: center;
      padding: 12vh 6vw;
      page-break-after: always;
      break-after: page;
    }
    h1 { font-size: min(16vw, 14vh); font-weight: 700; letter-spacing: -0.05em; line-height: 0.95 }
    h2 { font-size: min(4vw, 5vh); font-weight: 500; letter-spacing: -0.03em; margin-top: 2vh }
    p { font-size: min(2.2vw, 2.8vh); line-height: 1.35; margin-top: 2vh; opacity: 0.8; max-width: 70ch }
    code { font-family: ui-monospace, Menlo, monospace; font-size: 0.92em }
    strong {
      display: block;
      color: var(--accent);
      font-size: min(28vw, 24vh);
      font-weight: 600;
      line-height: 0.95;
      margin-bottom: 2vh;
    }
    strong b { color: var(--ink); font-size: 0.45em; margin-left: 0.12em }
    .muted { opacity: 0.65; font-size: 0.9em }
    .pipeline svg {
      width: min(88vw, 900px);
      margin: 3vh auto 0;
      stroke: currentColor;
      stroke-width: 3;
      fill: none;
    }
    .pipeline .accent { stroke: var(--accent) }
    .pipeline .number { fill: currentColor; stroke: none; font: 600 20px sans-serif; text-anchor: middle }
    .pipeline .caption { fill: var(--muted); stroke: none; font: 14px sans-serif }
    .pipeline .summary { text-align: center; margin-top: 2vh }
    ul.areas { list-style: none; padding: 0; margin-top: 3vh; text-align: left; display: inline-block }
    ul.areas li { font-size: min(2vw, 2.4vh); margin: 1vh 0; opacity: 0.85 }
    @media print {
      .slide { height: 9in; min-height: 0 }
    }
  </style>
</head>
<body>
  <main class="deck">${slides}</main>
</body>
</html>`
}