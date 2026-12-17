import { readFileSync } from 'node:fs'
import path from 'node:path'

import { DEFAULT_CONFIG } from './config.mjs'

const SENTRY_DETAIL_CONCURRENCY = 6
const TOP_OPERATIONAL_ISSUES_LIMIT = 8

const SENTRY_BUCKET_RULES = [
  [
    'networkNoise',
    /ERR_NETWORK|ECONNABORTED|Network Error|timeout (?:of \d+ms )?exceeded|Load failed/i,
  ],
  [
    'staleChunk',
    /Failed to fetch dynamically imported module|Unable to preload CSS|not a valid JavaScript MIME type for module script/i,
  ],
  [
    'backend5xx',
    /(?:RequestFailure|AxiosError|fetch failed).*?(?:\b5\d{2}\b|status code 5\d{2})/i,
  ],
  [
    'authAndClient4xx',
    /(?:RequestFailure|AxiosError|Unauthorized).*?(?:\b4\d{2}\b|status code 4\d{2})/i,
  ],
]

export const parseEnvFile = (raw) => {
  const values = {}

  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    const eqIdx = trimmed.indexOf('=')

    if (!trimmed || trimmed.startsWith('#') || eqIdx === -1) {
      continue
    }

    const key = trimmed.slice(0, eqIdx).trim()
    let val = trimmed.slice(eqIdx + 1).trim()

    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }

    if (key) {
      values[key] = val
    }
  }

  return values
}

export const loadDotEnvFallback = (cwd) => {
  try {
    const raw = readFileSync(path.join(cwd, '.env'), 'utf8')

    for (const [key, value] of Object.entries(parseEnvFile(raw))) {
      if (process.env[key] === undefined && value !== '') {
        process.env[key] = value
      }
    }
  } catch {
    return
  }
}

export const classifySentryIssueTitle = (title) => {
  const text = title ?? ''

  for (const [bucket, pattern] of SENTRY_BUCKET_RULES) {
    if (pattern.test(text)) {
      return bucket
    }
  }

  return 'appRuntime'
}

export const parseNextSentryLink = (linkHeader) => {
  for (const part of (linkHeader ?? '').split(',')) {
    if (part.includes('rel="next"') && part.includes('results="true"')) {
      const match = /<([^>]+)>/.exec(part)

      if (match) {
        return match[1]
      }
    }
  }

  return null
}

const emptySentryResult = (status, extra = {}) => ({
  status,
  totalFirstPartyIssues: 0,
  buckets: {
    appRuntime: 0,
    staleChunk: 0,
    backend5xx: 0,
    authAndClient4xx: 0,
    networkNoise: 0,
  },
  regressionIssueCount: 0,
  affectedReleases: [],
  appRuntimeIssues: [],
  topOperationalIssues: [],
  ...extra,
})

export const fetchSentryReleaseRegressions = async ({
  deployedShas,
  sinceIso,
  untilIso,
  sentryConfig = DEFAULT_CONFIG.sentry,
}) => {
  const token = process.env.SENTRY_AUTH_TOKEN

  if (!token) {
    return emptySentryResult('not_configured', {
      note: 'Set SENTRY_AUTH_TOKEN in .env or the environment to enable Sentry signals.',
    })
  }

  const org = sentryConfig.org ?? process.env.SENTRY_ORG
  const project = sentryConfig.project ?? process.env.SENTRY_PROJECT

  if (!org || !project) {
    return emptySentryResult('not_configured', {
      note: 'Set sentry.org and sentry.project in quality-signals.config.json or SENTRY_ORG / SENTRY_PROJECT.',
    })
  }

  const maxPages = sentryConfig.maxPages ?? DEFAULT_CONFIG.sentry.maxPages
  const environment = sentryConfig.environment ?? 'production'
  const searchQuery = sentryConfig.issueSearchQuery ?? DEFAULT_CONFIG.sentry.issueSearchQuery
  const headers = { Authorization: `Bearer ${token}` }

  try {
    const projectRes = await fetch(`https://sentry.io/api/0/projects/${org}/${project}/`, {
      headers,
    })

    if (!projectRes.ok) {
      return emptySentryResult('error', {
        error: `Sentry project lookup HTTP ${projectRes.status}`,
      })
    }

    const projectData = await projectRes.json()
    let nextUrl =
      `https://sentry.io/api/0/organizations/${org}/issues/?project=${encodeURIComponent(projectData.id)}` +
      `&environment=${encodeURIComponent(environment)}&start=${encodeURIComponent(sinceIso)}&end=${encodeURIComponent(untilIso)}` +
      `&query=${encodeURIComponent(searchQuery)}&limit=100`

    const rawIssues = []

    for (let page = 0; page < maxPages && nextUrl; page += 1) {
      const res = await fetch(nextUrl, { headers })

      if (!res.ok) {
        return emptySentryResult('error', { error: `Sentry issues API HTTP ${res.status}` })
      }

      const batch = await res.json()

      if (Array.isArray(batch)) {
        rawIssues.push(...batch)
      }

      nextUrl = parseNextSentryLink(res.headers.get('link'))
    }

    const buckets = {
      appRuntime: [],
      staleChunk: [],
      backend5xx: [],
      authAndClient4xx: [],
      networkNoise: [],
    }

    for (const issue of rawIssues) {
      buckets[classifySentryIssueTitle(issue.title)].push(issue)
    }

    const shaSet = new Set(deployedShas)
    const appRuntimeDetailed = []

    for (let i = 0; i < buckets.appRuntime.length; i += SENTRY_DETAIL_CONCURRENCY) {
      const details = await Promise.all(
        buckets.appRuntime.slice(i, i + SENTRY_DETAIL_CONCURRENCY).map(async (issue) => {
          try {
            const res = await fetch(
              `https://sentry.io/api/0/organizations/${org}/issues/${issue.id}/`,
              { headers },
            )

            return {
              issue,
              firstRelease: res.ok ? ((await res.json()).firstRelease?.version ?? null) : null,
            }
          } catch {
            return { issue, firstRelease: null }
          }
        }),
      )

      for (const { issue, firstRelease } of details) {
        appRuntimeDetailed.push({
          id: issue.shortId ?? issue.id,
          title: issue.title,
          culprit: issue.culprit ?? '',
          status: issue.status,
          firstSeen: issue.firstSeen,
          firstRelease,
          introducedInWindow: Boolean(firstRelease && shaSet.has(firstRelease)),
          events: Number(issue.count ?? 0),
          users: Number(issue.userCount ?? 0),
          permalink: issue.permalink,
        })
      }
    }

    appRuntimeDetailed.sort((a, b) => b.users - a.users || b.events - a.events)
    const releaseRegressions = appRuntimeDetailed.filter(
      (issue) => issue.introducedInWindow && issue.users >= 1,
    )
    const affectedReleases = [...new Set(releaseRegressions.map((issue) => issue.firstRelease))]

    const topOperationalIssues = ['staleChunk', 'backend5xx', 'authAndClient4xx']
      .flatMap((bucket) => buckets[bucket].map((issue) => ({ bucket, issue })))
      .sort((a, b) => Number(b.issue.userCount ?? 0) - Number(a.issue.userCount ?? 0))
      .slice(0, TOP_OPERATIONAL_ISSUES_LIMIT)
      .map(({ bucket, issue }) => ({
        bucket,
        id: issue.shortId ?? issue.id,
        title: issue.title,
        events: Number(issue.count ?? 0),
        users: Number(issue.userCount ?? 0),
        permalink: issue.permalink,
      }))

    return {
      status: 'connected',
      org,
      project,
      totalFirstPartyIssues: rawIssues.length,
      buckets: Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, v.length])),
      regressionIssueCount: releaseRegressions.length,
      affectedReleases,
      appRuntimeIssues: appRuntimeDetailed,
      topOperationalIssues,
    }
  } catch (error) {
    return emptySentryResult('error', {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}