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
      `<h2>Data sources</h2><div class="pipeline"><svg viewBox="0 0 920 220" role="img" aria-label="Data flow diagram"><path d="M40 110 H200"/><path d="M280 110 H440"/><path d="M520 110 H680"/><path d="M760 110 H880"/><circle cx="40" cy="110" r="28" class="accent"/><circle cx="280" cy="110" r="28"/><circle cx="520" cy="110" r="28"/><circle cx="760" cy="110" r="28"/><text x="40" y="118" class="number">git</text><text x="280" y="118" class="number">gh</text><text x="520" y="118" class="number">Δ</text><text x="760" y="118" class="number">⚡</text><text x="120" y="70" class="caption">first-parent log</text><text x="360" y="70" class="caption">merged PRs + Actions</text><text x="600" y="70" class="caption">14d line rework</text><text x="820" y="70" class="caption">optional Sentry</text></svg><p class="summary"><b>Team aggregate only</b> — no per-author metrics. CFR is rule-based (reverts + Sentry release regressions / verified deploys).</p></div>`,
    ),
  )

  slides.push(
    slide(
      'cfr',
      `<strong>${esc(fmtPct(hardFloorCfr.ratePct))}<b>CFR</b></strong><h2>Hard-floor change failure rate</h2><p>${esc(hardFloorCfr.failedDeployCount)} failures / ${esc(deploys.count)} production deploys<br><span class="muted">${esc(hardFloorCfr.formula)}</span></p>`,
    ),
  )

  slides.push(
    slide(
      'deploys',
      `<strong>${esc(deploys.count)}</strong><h2>Production deploys</h2><p>Method: <b>${esc(deploys.method)}</b><br>Workflow <code>${esc(deploys.workflowFile)}</code> · branch <code>${esc(deploys.branch)}</code></p>`,
    ),
  )

  slides.push(
    slide(
      'reverts',
      `<strong>${esc(prSummary.revertCount)}</strong><h2>Revert PRs</h2><p>${prSummary.reverts.length > 0 ? esc(prSummary.reverts.map((r) => `#${r.number}`).join(' · ')) : 'None in window'}</p>`,
    ),
  )

  const sentryHeadline =
    sentry.status === 'connected'
      ? `${sentry.affectedReleases.length} releases · ${sentry.regressionIssueCount} regressions`
      : sentry.status
  slides.push(
    slide(
      'sentry',
      `<strong>${esc(sentryHeadline)}</strong><h2>Sentry (optional)</h2><p>${esc(sentry.status === 'connected' ? `${sentry.totalFirstPartyIssues} filtered prod issues (${sentry.org}/${sentry.project})` : sentry.note ?? 'Connect with SENTRY_AUTH_TOKEN + org/project config')}</p>`,
    ),
  )

  slides.push(
    slide(
      'rework-mature',
      `<strong>${esc(fmtPct(rework.matureCohort?.reworkRatePct))}<b>rework</b></strong><h2>${esc(rework.windowDays ?? 14)}-day git rework</h2><p>Mature: ${esc(rework.matureCohort?.reworkedLines ?? 0)} / ${esc(rework.matureCohort?.addedLines ?? 0)} lines · All commits: ${esc(fmtPct(rework.allCommits?.reworkRatePct))} (${esc(rework.allCommits?.reworkedLines ?? 0)} / ${esc(rework.allCommits?.addedLines ?? 0)})</p>`,
    ),
  )

  slides.push(
    slide(
      'pr-size',
      `<strong>${esc(prSummary.medianCodeLoc ?? '—')}<b>LOC</b></strong><h2>Median code delta per PR</h2><p>p75 ${esc(prSummary.p75CodeLoc ?? 'n/a')} · p90 ${esc(prSummary.p90CodeLoc ?? 'n/a')} · ${esc(prSummary.totalMergedPrs)} merged PRs</p>`,
    ),
  )

  slides.push(
    slide(
      'review-depth',
      `<strong>${esc(prSummary.large500ZeroFeedbackPct)}%<b>silent</b></strong><h2>Large PR review depth</h2><p>${esc(prSummary.large500ZeroFeedbackCount)} / ${esc(prSummary.large500Count)} PRs ≥500 LOC with zero human feedback<br>${esc(prSummary.xl1000FastUnder5mCount)} / ${esc(prSummary.xl1000Count)} PRs ≥1k LOC approved &lt;${fastMin}m</p>`,
    ),
  )

  slides.push(
    slide(
      'fix-ratio',
      `<strong>${esc(prSummary.rawFixRatioPct)}%</strong><h2>Raw fix: PR ratio</h2><p>${esc(prSummary.fixCandidateCount)} / ${esc(prSummary.totalMergedPrs)} merged PRs (candidates for manual triage — not counted in hard-floor CFR)</p>`,
    ),
  )

  const areas =
    rework.topReworkedAreas?.length > 0
      ? rework.topReworkedAreas.map((a) => `<li><code>${esc(a.area)}</code> — ${esc(a.reworkedLines)} lines</li>`).join('')
      : '<li>No rework hotspots in window</li>'
  slides.push(slide('areas', `<h2>Top rework areas</h2><ul class="areas">${areas}</ul>`))

  slides.push(
    slide(
      'close',
      `<h1>Signals,<br>not scores</h1><p>Re-run from the target repo:<br><code>node scripts/collectSignals.mjs --days 90 --pdf report.pdf</code></p>`,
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
    * { box-sizing: border-box }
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
    .pipeline .number { fill: currentColor; stroke: none; font: 600 22px sans-serif }
    .pipeline .caption { fill: var(--muted); stroke: none; font: 14px sans-serif }
    .pipeline .summary { text-align: center; margin-top: 2vh }
    ul.areas { list-style: none; padding: 0; margin-top: 3vh; text-align: left; display: inline-block }
    ul.areas li { font-size: min(2vw, 2.4vh); margin: 1vh 0; opacity: 0.85 }
    @media print {
      .slide { min-height: 100vh }
    }
  </style>
</head>
<body>
  <main class="deck">${slides}</main>
</body>
</html>`
}