import { describe, expect, it } from 'vitest'

import {
  extractTicketIds,
  isFixCandidateTitle,
  isRevertTitle,
  percentile,
  summarizePullRequests,
} from './githubSignals.mjs'

const buildPr = (overrides = {}) => ({
  number: 1,
  title: 'feat(chat): add message view',
  url: 'https://example.com/1',
  bodyText: '',
  createdAt: '2026-11-01T10:00:00Z',
  mergedAt: '2026-11-01T11:00:00Z',
  additions: 100,
  deletions: 20,
  author: { login: 'devA', __typename: 'User' },
  mergeCommit: { oid: 'sha1' },
  labels: { nodes: [] },
  reviews: { nodes: [] },
  comments: { nodes: [] },
  timelineItems: { nodes: [] },
  ...overrides,
})

describe('extractTicketIds', () => {
  it('extracts unique ticket identifiers from free text', () => {
    const result = extractTicketIds('fix(chat): PROJ-205 and team-99 (PROJ-205)', 'PROJ-\\d+|TEAM-\\d+')

    expect(result).toEqual(['PROJ-205', 'TEAM-99'])
  })
})

describe('summarizePullRequests', () => {
  it('counts XL PRs approved under five minutes using FAST_APPROVAL_SECONDS default', () => {
    const pr = buildPr({
      additions: 1000,
      deletions: 0,
      createdAt: '2026-11-01T10:00:00Z',
      reviews: {
        nodes: [
          {
            state: 'APPROVED',
            submittedAt: '2026-11-01T10:04:59Z',
            bodyText: 'LGTM',
            author: { login: 'devB', __typename: 'User' },
            comments: { totalCount: 0 },
          },
        ],
      },
    })

    const summary = summarizePullRequests([pr])

    expect(summary.xl1000FastUnder5mCount).toBe(1)
  })

  it('excludes lockfiles when computing code LOC from file diffs', () => {
    const pr = buildPr({ number: 10, additions: 1500, deletions: 100 })
    const files = new Map([
      [
        10,
        [
          { path: 'pnpm-lock.yaml', additions: 900, deletions: 50 },
          { path: 'src/app/Chat.tsx', additions: 600, deletions: 50 },
        ],
      ],
    ])

    const summary = summarizePullRequests([pr], files)

    expect(summary.medianCodeLoc).toBe(650)
  })

  it('does not discard the unseen part of a truncated file list', () => {
    const pr = buildPr({ additions: 1200, deletions: 100 })
    const partial = new Map([[1, [{ path: 'yarn.lock', additions: 100, deletions: 20 }]]])
    expect(summarizePullRequests([pr], partial).medianCodeLoc).toBe(1180)
  })

  it('collects reverts and fix candidates', () => {
    const revertPr = buildPr({ number: 20, title: 'Revert "feat(auth): cleanup"', mergeCommit: { oid: 'sha20' } })
    const fixPr = buildPr({
      number: 21,
      title: 'fix(app): stop Safari crash (PROJ-1290)',
      bodyText: 'Guard optional URL parser',
      mergeCommit: { oid: 'sha21' },
    })
    const files = new Map([[21, [{ path: 'src/lib/url.ts', additions: 12, deletions: 4 }]]])

    const summary = summarizePullRequests([revertPr, fixPr], files)

    expect(summary).toEqual(
      expect.objectContaining({
        revertCount: 1,
        fixCandidateCount: 1,
        fixCandidates: [expect.objectContaining({ tickets: ['PROJ-1290'], areas: ['src/lib'] })],
      }),
    )
  })
})

describe('isRevertTitle', () => {
  it('matches revert titles', () => {
    expect(isRevertTitle('Revert "PROJ-1273: cleanup"')).toBe(true)
  })
})

describe('isFixCandidateTitle', () => {
  it('matches fix and hotfix titles but not reverts', () => {
    expect(isFixCandidateTitle('fix(ui): spacing')).toBe(true)
    expect(isFixCandidateTitle('Revert "fix(ui): spacing"')).toBe(false)
  })
})

describe('percentile', () => {
  it('uses nearest rank for an exact percentile boundary', () => {
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBe(9)
  })

  it('returns null for an empty list', () => {
    expect(percentile([], 0.5)).toBeNull()
  })
})