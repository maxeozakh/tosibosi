import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  classifySentryIssueTitle,
  fetchSentryReleaseRegressions,
  parseEnvFile,
  parseNextSentryLink,
} from './sentrySignals.mjs'

const createJsonResponse = (body, { ok = true, status = 200, link = null } = {}) => ({
  ok,
  status,
  headers: { get: (name) => (name.toLowerCase() === 'link' ? link : null) },
  json: async () => body,
})

describe('classifySentryIssueTitle', () => {
  it('buckets common operational noise', () => {
    expect(classifySentryIssueTitle('RequestFailure: GET /api: ERR_NETWORK')).toBe('networkNoise')
    expect(classifySentryIssueTitle('Failed to fetch dynamically imported module: https://cdn/app.js')).toBe(
      'staleChunk',
    )
    expect(classifySentryIssueTitle('RequestFailure: POST /api: 503')).toBe('backend5xx')
    expect(classifySentryIssueTitle('TypeError: undefined is not a function')).toBe('appRuntime')
  })
})

describe('fetchSentryReleaseRegressions', () => {
  const savedEnv = {}

  beforeEach(() => {
    savedEnv.SENTRY_AUTH_TOKEN = process.env.SENTRY_AUTH_TOKEN
    savedEnv.SENTRY_ORG = process.env.SENTRY_ORG
    savedEnv.SENTRY_PROJECT = process.env.SENTRY_PROJECT
    delete process.env.SENTRY_AUTH_TOKEN
    delete process.env.SENTRY_ORG
    delete process.env.SENTRY_PROJECT
  })

  afterEach(() => {
    vi.restoreAllMocks()

    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = value
      }
    }
  })

  it('returns not_configured without network when token is absent', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    const result = await fetchSentryReleaseRegressions({
      deployedShas: ['sha1'],
      sinceIso: '2026-11-01T00:00:00Z',
      untilIso: '2026-12-01T00:00:00Z',
    })

    expect(result.status).toBe('not_configured')
    expect(fetchSpy.mock.calls.length).toBe(0)
  })

  it('flags appRuntime issues introduced in deployed SHAs', async () => {
    process.env.SENTRY_AUTH_TOKEN = 'tok_test'
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(createJsonResponse({ id: '42' }))
      .mockResolvedValueOnce(
        createJsonResponse([
          {
            id: '100',
            shortId: 'APP-100',
            title: 'TypeError: parser is not a function',
            count: '18',
            userCount: 5,
            permalink: 'https://sentry.io/100',
          },
        ]),
      )
      .mockResolvedValueOnce(createJsonResponse({ firstRelease: { version: 'sha_deployed_1' } }))

    const result = await fetchSentryReleaseRegressions({
      deployedShas: ['sha_deployed_1'],
      sinceIso: '2026-11-01T00:00:00Z',
      untilIso: '2026-12-01T00:00:00Z',
      sentryConfig: { org: 'acme', project: 'web-app', maxPages: 3, environment: 'production' },
    })

    expect(result).toEqual(
      expect.objectContaining({
        status: 'connected',
        regressionIssueCount: 1,
        affectedReleases: ['sha_deployed_1'],
      }),
    )
  })
})

describe('parseEnvFile', () => {
  it('parses simple env files', () => {
    expect(parseEnvFile('TOKEN=abc\n# comment\nX="y"')).toEqual({ TOKEN: 'abc', X: 'y' })
  })
})

describe('parseNextSentryLink', () => {
  it('reads the next URL when results=true', () => {
    const header = '<https://sentry.io/page2>; rel="next"; results="true"'

    expect(parseNextSentryLink(header)).toBe('https://sentry.io/page2')
  })
})