import { describe, expect, it } from 'vitest'

import { computeReworkFromGitLog, isExcludedPath, REWORK_WINDOW_DAYS } from './gitRework.mjs'

const SECONDS_PER_DAY = 86_400
const REWORK_WINDOW_SECONDS = REWORK_WINDOW_DAYS * SECONDS_PER_DAY
const BASE_TS = 1_700_000_000

describe('isExcludedPath', () => {
  it('excludes common lockfiles', () => {
    expect(isExcludedPath('pnpm-lock.yaml')).toBe(true)
    expect(isExcludedPath('package-lock.json')).toBe(true)
  })

  it('excludes generated TypeScript and SVG assets', () => {
    expect(isExcludedPath('src/routes/routeTree.gen.ts')).toBe(true)
    expect(isExcludedPath('public/logo.svg')).toBe(true)
  })

  it('excludes JSON files under src/', () => {
    expect(isExcludedPath('src/locales/en.json')).toBe(true)
  })

  it('includes root-level JSON and typical source files', () => {
    expect(isExcludedPath('package.json')).toBe(false)
    expect(isExcludedPath('src/lib/http/client.ts')).toBe(false)
  })
})

describe('computeReworkFromGitLog', () => {
  it('counts lines modified at the exact rework window boundary', () => {
    const rawLog = [
      `COMMIT|aaaa1111|${BASE_TS}`,
      'diff --git a/src/lib/chat/index.ts b/src/lib/chat/index.ts',
      '@@ -0,0 +1,10 @@',
      `COMMIT|bbbb2222|${BASE_TS + REWORK_WINDOW_SECONDS}`,
      'diff --git a/src/lib/chat/index.ts b/src/lib/chat/index.ts',
      '@@ -1,4 +1,4 @@',
    ].join('\n')

    const result = computeReworkFromGitLog(rawLog, BASE_TS, BASE_TS + 30 * SECONDS_PER_DAY)

    expect(result.allCommits).toEqual({
      addedLines: 14,
      reworkedLines: 4,
      reworkRatePct: 28.6,
    })
  })

  it('ignores lines modified one second past the rework window', () => {
    const rawLog = [
      `COMMIT|aaaa1111|${BASE_TS}`,
      'diff --git a/src/lib/chat/index.ts b/src/lib/chat/index.ts',
      '@@ -0,0 +1,10 @@',
      `COMMIT|bbbb2222|${BASE_TS + REWORK_WINDOW_SECONDS + 1}`,
      'diff --git a/src/lib/chat/index.ts b/src/lib/chat/index.ts',
      '@@ -1,4 +1,4 @@',
    ].join('\n')

    const result = computeReworkFromGitLog(rawLog, BASE_TS, BASE_TS + 30 * SECONDS_PER_DAY)

    expect(result.allCommits.reworkedLines).toBe(0)
  })

  it('preserves line age across renames', () => {
    const rawLog = [
      `COMMIT|aaaa1111|${BASE_TS}`,
      'diff --git a/src/lib/chat/old.ts b/src/lib/chat/old.ts',
      '@@ -0,0 +1,10 @@',
      `COMMIT|bbbb2222|${BASE_TS + 5 * SECONDS_PER_DAY}`,
      'diff --git a/src/lib/chat/old.ts b/src/lib/chat/renamed.ts',
      'rename from src/lib/chat/old.ts',
      'rename to src/lib/chat/renamed.ts',
      `COMMIT|cccc3333|${BASE_TS + 6 * SECONDS_PER_DAY}`,
      'diff --git a/src/lib/chat/renamed.ts b/src/lib/chat/renamed.ts',
      '@@ -2,3 +2,4 @@',
    ].join('\n')

    const result = computeReworkFromGitLog(rawLog, BASE_TS, BASE_TS + 25 * SECONDS_PER_DAY)

    expect(result.matureCohort).toEqual(
      expect.objectContaining({
        addedLines: 14,
        reworkedLines: 3,
        reworkRatePct: 21.4,
      }),
    )
  })

  it('ranks top reworked areas and caps the list at five', () => {
    const areas = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta']
    const addBlocks = areas.flatMap((name, idx) => [
      `diff --git a/src/features/${name}/file.ts b/src/features/${name}/file.ts`,
      `@@ -0,0 +1,${idx + 2} @@`,
    ])
    const editBlocks = areas.flatMap((name, idx) => [
      `diff --git a/src/features/${name}/file.ts b/src/features/${name}/file.ts`,
      `@@ -1,${idx + 1} +1,${idx + 1} @@`,
    ])
    const rawLog = [
      `COMMIT|aaaa1111|${BASE_TS}`,
      ...addBlocks,
      `COMMIT|bbbb2222|${BASE_TS + SECONDS_PER_DAY}`,
      ...editBlocks,
    ].join('\n')

    const result = computeReworkFromGitLog(rawLog, BASE_TS, BASE_TS + 20 * SECONDS_PER_DAY)

    expect(result.topReworkedAreas).toHaveLength(5)
    expect(result.topReworkedAreas[0].area).toBe('src/features/zeta')
  })
})