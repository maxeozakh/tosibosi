import { execFileSync } from 'node:child_process'

import { DEFAULT_CONFIG, createPathExclusionChecker } from './config.mjs'

export const LARGE_PR_LOC_THRESHOLD = DEFAULT_CONFIG.github.largePrLocThreshold
export const XL_PR_LOC_THRESHOLD = DEFAULT_CONFIG.github.xlPrLocThreshold
export const FAST_APPROVAL_SECONDS = DEFAULT_CONFIG.github.fastApprovalSeconds
export const MIN_SUBSTANTIVE_REVIEW_BODY_CHARS = 15

const FILE_FETCH_LOC_THRESHOLD = 300
const GRAPHQL_BATCH_SIZE = 25
const BODY_SNIPPET_MAX_CHARS = 600
const MAX_PR_AREAS = 6
const EXEC_MAX_BUFFER_BYTES = 32 * 1024 * 1024

const REVERT_TITLE_PATTERN = /^revert\b/i
const FIX_TITLE_PATTERN = /^(?:fix|hotfix)(?:\([^)]+\))?!?:|\bhotfix\b/i

const toPct = (num, den) => (den > 0 ? Number(((num / den) * 100).toFixed(1)) : 0)

export const buildTicketPattern = (patternSource) => new RegExp(`\\b(?:${patternSource})\\b`, 'gi')

export const extractTicketIds = (text, ticketPatternSource = DEFAULT_CONFIG.github.ticketIdPattern) => {
  if (!text) {
    return []
  }

  return [...new Set((text.match(buildTicketPattern(ticketPatternSource)) ?? []).map((id) => id.toUpperCase()))]
}

export const isRevertTitle = (title) => REVERT_TITLE_PATTERN.test((title ?? '').trim())

export const isFixCandidateTitle = (title) =>
  !isRevertTitle(title) && FIX_TITLE_PATTERN.test((title ?? '').trim())

export const percentile = (sortedNumbers, ratio) => {
  if (sortedNumbers.length === 0) {
    return null
  }

  const idx = Math.max(0, Math.ceil(sortedNumbers.length * ratio) - 1)

  return sortedNumbers[idx]
}

const analyzeReviewSignals = (pr) => {
  const prAuthor = pr.author?.login ?? null
  const createdMs = Date.parse(pr.createdAt)
  const approvals = []
  let humanFeedbackCount = 0

  for (const review of pr.reviews?.nodes ?? []) {
    const reviewer = review.author

    if (!reviewer || reviewer.__typename !== 'User' || reviewer.login === prAuthor) {
      continue
    }

    humanFeedbackCount += review.comments?.totalCount ?? 0

    if (review.state === 'CHANGES_REQUESTED') {
      humanFeedbackCount += 1
    }

    if ((review.bodyText ?? '').trim().length > MIN_SUBSTANTIVE_REVIEW_BODY_CHARS) {
      humanFeedbackCount += 1
    }

    if (review.state === 'APPROVED' && review.submittedAt) {
      approvals.push(Date.parse(review.submittedAt))
    }
  }

  for (const comment of pr.comments?.nodes ?? []) {
    if (comment.author?.__typename === 'User' && comment.author.login !== prAuthor) {
      humanFeedbackCount += 1
    }
  }

  approvals.sort((a, b) => a - b)
  const firstApprovalMs = approvals[0] ?? null

  if (firstApprovalMs === null) {
    return { humanFeedbackCount, readyToApprovalSec: null }
  }

  const readyTimes = (pr.timelineItems?.nodes ?? [])
    .filter((item) => item.__typename === 'ReadyForReviewEvent' && item.createdAt)
    .map((item) => Date.parse(item.createdAt))
    .filter((ts) => ts <= firstApprovalMs)

  const baselineMs = readyTimes.length > 0 ? Math.max(...readyTimes) : createdMs

  return {
    humanFeedbackCount,
    readyToApprovalSec: Math.max(0, Math.round((firstApprovalMs - baselineMs) / 1000)),
  }
}

const toPrArea = (filePath, areaSegmentDepth) => {
  const parts = filePath.split('/')
  const last = parts[parts.length - 1] ?? ''
  const segments = last.includes('.') ? parts.slice(0, -1) : parts

  if (segments[0] === 'src' && segments.length >= 2) {
    const depth = Math.min(areaSegmentDepth, segments.length)
    return segments.slice(0, depth).join('/')
  }

  return segments.slice(0, Math.min(2, segments.length)).join('/')
}

export const summarizePullRequests = (pullRequests, filesByPrNumber = new Map(), options = {}) => {
  const isExcludedPath = options.isExcludedPath ?? createPathExclusionChecker()
  const ticketPattern = options.ticketIdPattern ?? DEFAULT_CONFIG.github.ticketIdPattern
  const largeThreshold = options.largePrLocThreshold ?? LARGE_PR_LOC_THRESHOLD
  const xlThreshold = options.xlPrLocThreshold ?? XL_PR_LOC_THRESHOLD
  const fastApprovalSeconds = options.fastApprovalSeconds ?? FAST_APPROVAL_SECONDS
  const areaSegmentDepth = options.areaSegmentDepth ?? DEFAULT_CONFIG.git.areaSegmentDepth

  const analyzed = []
  const reverts = []
  const fixCandidates = []

  for (const pr of pullRequests) {
    const prFiles = filesByPrNumber.get(pr.number)
    let codeAdd = pr.additions ?? 0
    let codeDel = pr.deletions ?? 0
    let areas = []

    if (prFiles) {
      const codeFiles = prFiles.filter((file) => !isExcludedPath(file.path))
      for (const file of prFiles) {
        if (isExcludedPath(file.path)) {
          codeAdd -= file.additions ?? 0
          codeDel -= file.deletions ?? 0
        }
      }
      areas = [...new Set(codeFiles.map((file) => toPrArea(file.path, areaSegmentDepth)))].slice(0, MAX_PR_AREAS)
    }

    const codeLoc = codeAdd + codeDel
    const { humanFeedbackCount, readyToApprovalSec } = analyzeReviewSignals(pr)
    const mergeSha = pr.mergeCommit?.oid ?? null
    const labels = (pr.labels?.nodes ?? []).map((label) => label.name)

    analyzed.push({ codeLoc, humanFeedbackCount, readyToApprovalSec })

    if (isRevertTitle(pr.title)) {
      reverts.push({
        number: pr.number,
        title: pr.title,
        url: pr.url,
        mergedAt: pr.mergedAt,
        mergeSha,
      })
    } else if (isFixCandidateTitle(pr.title)) {
      const cleanBody = (pr.bodyText ?? '').replace(/\s+/g, ' ').trim()
      fixCandidates.push({
        number: pr.number,
        title: pr.title,
        url: pr.url,
        mergedAt: pr.mergedAt,
        mergeSha,
        codeLoc,
        labels,
        tickets: extractTicketIds(`${pr.title} ${cleanBody}`, ticketPattern),
        areas,
        bodySnippet: cleanBody.slice(0, BODY_SNIPPET_MAX_CHARS),
      })
    }
  }

  const total = analyzed.length
  const sortedLocs = analyzed.map((pr) => pr.codeLoc).sort((a, b) => a - b)
  const sortedApprovalSec = analyzed
    .map((pr) => pr.readyToApprovalSec)
    .filter((sec) => sec !== null)
    .sort((a, b) => a - b)

  const large500 = analyzed.filter((pr) => pr.codeLoc >= largeThreshold)
  const large500ZeroFeedback = large500.filter((pr) => pr.humanFeedbackCount === 0)
  const xl1000 = analyzed.filter((pr) => pr.codeLoc >= xlThreshold)
  const xl1000Fast = xl1000.filter(
    (pr) => pr.readyToApprovalSec !== null && pr.readyToApprovalSec < fastApprovalSeconds,
  )

  return {
    totalMergedPrs: total,
    medianCodeLoc: percentile(sortedLocs, 0.5),
    p90CodeLoc: percentile(sortedLocs, 0.9),
    medianReadyToApprovalMin:
      sortedApprovalSec.length > 0 ? Math.round(percentile(sortedApprovalSec, 0.5) / 60) : null,
    large500Count: large500.length,
    large500ZeroFeedbackCount: large500ZeroFeedback.length,
    large500ZeroFeedbackPct: toPct(large500ZeroFeedback.length, large500.length),
    xl1000Count: xl1000.length,
    xl1000FastUnder5mCount: xl1000Fast.length,
    allZeroFeedbackPct: toPct(analyzed.filter((pr) => pr.humanFeedbackCount === 0).length, total),
    revertCount: reverts.length,
    fixCandidateCount: fixCandidates.length,
    rawFixRatioPct: toPct(fixCandidates.length, total),
    reverts,
    fixCandidates,
  }
}

const runGh = (ghArgs, cwd) => {
  const output = execFileSync('gh', ghArgs, {
    cwd,
    encoding: 'utf8',
    maxBuffer: EXEC_MAX_BUFFER_BYTES,
  })

  try {
    return JSON.parse(output)
  } catch (error) {
    throw new Error(
      `Failed to parse gh output: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

export const resolveTarget = (cwd, options, config) => {
  const repoArgs = options.repo ? [options.repo] : []
  const metadata = runGh(['repo', 'view', ...repoArgs, '--json', 'nameWithOwner,defaultBranchRef'], cwd)
  const branch = config.github.defaultBranch ?? metadata.defaultBranchRef?.name
  if (!branch) {
    throw new Error('No default branch found. Set QS_GITHUB_BRANCH to the branch to analyze.')
  }
  return { repo: metadata.nameWithOwner, branch, ref: options.ref ?? `origin/${branch}` }
}

export const fetchMergedPrs = (repo, sinceDateStr, untilDateStr, cwd) => {
  const query = `query($q:String!,$cursor:String){search(query:$q,type:ISSUE,first:50,after:$cursor){pageInfo{hasNextPage endCursor}nodes{... on PullRequest{number title url bodyText createdAt mergedAt additions deletions author{login __typename} mergeCommit{oid} labels(first:10){nodes{name}} reviews(first:40){nodes{state submittedAt bodyText author{login __typename} comments{totalCount}}} comments(first:40){nodes{author{login __typename}}} timelineItems(first:20,itemTypes:[READY_FOR_REVIEW_EVENT]){nodes{__typename ... on ReadyForReviewEvent{createdAt}}}}}}}`
  const searchQuery = `repo:${repo} is:pr is:merged merged:${sinceDateStr}..${untilDateStr}`
  const results = []
  let cursor = null

  while (true) {
    const ghArgs = ['api', 'graphql', '-f', `query=${query}`, '-F', `q=${searchQuery}`]

    if (cursor) {
      ghArgs.push('-F', `cursor=${cursor}`)
    }

    const search = runGh(ghArgs, cwd).data.search
    results.push(...search.nodes.filter((node) => node?.number))

    if (!search.pageInfo.hasNextPage) {
      break
    }

    cursor = search.pageInfo.endCursor
  }

  return results
}

export const fetchFilesForSelectedPrs = (repo, prNumbers, cwd) => {
  const [owner, name] = repo.split('/')
  const filesMap = new Map()

  for (let i = 0; i < prNumbers.length; i += GRAPHQL_BATCH_SIZE) {
    const fields = prNumbers
      .slice(i, i + GRAPHQL_BATCH_SIZE)
      .map(
        (num) =>
          `pr${num}:pullRequest(number:${num}){number files(first:100){nodes{path additions deletions}}}`,
      )
      .join(' ')

    const repoNode = runGh(
      ['api', 'graphql', '-f', `query=query{repository(owner:"${owner}",name:"${name}"){${fields}}}`],
      cwd,
    ).data.repository

    for (const value of Object.values(repoNode)) {
      if (value) {
        filesMap.set(value.number, value.files.nodes)
      }
    }
  }

  return filesMap
}

const collectDeployShas = (repo, sinceDateStr, untilDateStr, cwd, githubConfig) => {
  const {
    defaultBranch,
    workflowFile,
    deployJobName,
    verifyDeployJob,
    deployJobVerifyRunLimit,
  } = githubConfig

  const dateRange = `${sinceDateStr}..${untilDateStr}`
  const runs = []

  for (let page = 1; ; page += 1) {
    const batch =
      runGh(
        [
          'api',
          `repos/${repo}/actions/workflows/${workflowFile}/runs?branch=${encodeURIComponent(defaultBranch)}&event=push&status=completed&created=${encodeURIComponent(dateRange)}&per_page=100&page=${page}`,
        ],
        cwd,
      ).workflow_runs ?? []

    runs.push(...batch)

    if (batch.length < 100) {
      break
    }
  }

  const successfulRuns = runs.filter((run) => run.conclusion === 'success')

  if (verifyDeployJob) {
    if (successfulRuns.length > deployJobVerifyRunLimit) {
      return { method: `job verification limit exceeded (${deployJobVerifyRunLimit} runs)` }
    }
    const deployedShas = new Set()
    let foundJob = false

    for (const run of successfulRuns) {
      const jobs = runGh(['api', `repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`], cwd).jobs ?? []
      const deployJob = jobs.find((job) => job.name === deployJobName)
      foundJob ||= Boolean(deployJob)
      if (deployJob?.conclusion === 'success') {
        deployedShas.add(run.head_sha)
      }
    }

    if (successfulRuns.length && !foundJob) {
      return { method: `deploy job not found: ${deployJobName}` }
    }
    return { method: `verified-job:${deployJobName}`, deployedShas: [...deployedShas] }
  }

  return {
    method: 'workflow only (job not verified)',
    deployedShas: [...new Set(successfulRuns.map((run) => run.head_sha))],
  }
}

export const fetchProdDeploys = (repo, sinceDateStr, untilDateStr, cwd, github = DEFAULT_CONFIG.github) => {
  const { workflowFile, defaultBranch: branch, deployJobName, verifyDeployJob } = github
  const unavailable = { workflowFile, branch, count: null, deployedShas: [], verified: false }
  if (!workflowFile || (verifyDeployJob && !deployJobName)) {
    return { ...unavailable, method: 'production workflow or job not configured' }
  }
  try {
    const result = collectDeployShas(repo, sinceDateStr, untilDateStr, cwd, github)
    if (!result.deployedShas) {
      return { ...unavailable, method: result.method }
    }
    return { ...result, workflowFile, branch, count: result.deployedShas.length, verified: verifyDeployJob }
  } catch {
    return { ...unavailable, method: 'Actions lookup failed; check workflow and permissions' }
  }
}

export const collectGithubSignals = ({ repo, sinceDateStr, untilDateStr, cwd, config }) => {
  const github = config?.github ?? DEFAULT_CONFIG.github
  const isExcludedPath = createPathExclusionChecker(config?.pathExclusions)
  const summarizeOptions = {
    isExcludedPath,
    ticketIdPattern: github.ticketIdPattern,
    largePrLocThreshold: github.largePrLocThreshold,
    xlPrLocThreshold: github.xlPrLocThreshold,
    fastApprovalSeconds: github.fastApprovalSeconds,
    areaSegmentDepth: config?.git?.areaSegmentDepth,
  }

  const mergedPrs = fetchMergedPrs(repo, sinceDateStr, untilDateStr, cwd)
  const prNumbersNeedingFiles = mergedPrs
    .filter(
      (pr) =>
        (pr.additions ?? 0) + (pr.deletions ?? 0) >= FILE_FETCH_LOC_THRESHOLD ||
        isFixCandidateTitle(pr.title),
    )
    .map((pr) => pr.number)

  const filesByPr =
    prNumbersNeedingFiles.length > 0
      ? fetchFilesForSelectedPrs(repo, prNumbersNeedingFiles, cwd)
      : new Map()

  return {
    prSummary: summarizePullRequests(mergedPrs, filesByPr, summarizeOptions),
    deploys: fetchProdDeploys(repo, sinceDateStr, untilDateStr, cwd, github),
  }
}