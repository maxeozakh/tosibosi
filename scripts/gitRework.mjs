import { execFileSync } from 'node:child_process'

import { DEFAULT_CONFIG, createPathExclusionChecker } from './config.mjs'

const SECONDS_PER_DAY = 86_400
const TOP_REWORKED_AREAS_LIMIT = 5
const GIT_MAX_BUFFER_BYTES = 128 * 1024 * 1024

const COMMIT_HEADER = /^COMMIT\|([0-9a-f]+)\|(\d+)$/
const DIFF_HEADER = /^diff --git a\/(.+) b\/(.+)$/
const RENAME_FROM = /^rename from (.+)$/
const RENAME_TO = /^rename to (.+)$/
const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

export const REWORK_WINDOW_DAYS = DEFAULT_CONFIG.git.reworkWindowDays

const toAreaKey = (filePath, areaSegmentDepth) => {
  const parts = filePath.split('/')

  if (parts[0] === 'src' && parts.length >= areaSegmentDepth) {
    return parts.slice(0, areaSegmentDepth).join('/')
  }

  if (parts.length >= 2) {
    return parts.slice(0, 2).join('/')
  }

  return parts[0] || '(root)'
}

const applyFileHunks = (existingLines, hunks, commitMeta, metrics, reworkWindowSeconds, isExcludedPath, areaSegmentDepth) => {
  const nextLines = []
  let cursor = 0

  for (const hunk of hunks) {
    const startIdx = hunk.oldCount === 0 ? hunk.oldStart : hunk.oldStart - 1
    const safeStart = Math.max(cursor, startIdx)

    while (cursor < safeStart) {
      nextLines.push(cursor < existingLines.length ? existingLines[cursor] : null)
      cursor += 1
    }

    for (let i = 0; i < hunk.oldCount; i += 1) {
      const removed = cursor < existingLines.length ? existingLines[cursor] : null
      cursor += 1

      if (removed && removed.commitSha !== commitMeta.sha) {
        const ageSec = commitMeta.ts - removed.ts

        if (ageSec >= 0 && ageSec <= reworkWindowSeconds) {
          metrics.reworkedAll += 1

          if (removed.mature) {
            metrics.reworkedMature += 1
          }

          const area = toAreaKey(hunk.filePath, areaSegmentDepth)
          metrics.reworkedByArea.set(area, (metrics.reworkedByArea.get(area) ?? 0) + 1)
        }
      }
    }

    const entry = commitMeta.inWindow
      ? { ts: commitMeta.ts, commitSha: commitMeta.sha, mature: commitMeta.mature }
      : null

    for (let i = 0; i < hunk.newCount; i += 1) {
      nextLines.push(entry)
    }

    if (commitMeta.inWindow) {
      metrics.addedAll += hunk.newCount

      if (commitMeta.mature) {
        metrics.addedMature += hunk.newCount
      }
    }
  }

  while (cursor < existingLines.length) {
    nextLines.push(existingLines[cursor])
    cursor += 1
  }

  return nextLines
}

export const computeReworkFromGitLog = (rawGitLog, windowStartSec, windowEndSec, options = {}) => {
  const reworkWindowDays = options.reworkWindowDays ?? REWORK_WINDOW_DAYS
  const reworkWindowSeconds = reworkWindowDays * SECONDS_PER_DAY
  const isExcludedPath = options.isExcludedPath ?? createPathExclusionChecker()
  const areaSegmentDepth = options.areaSegmentDepth ?? DEFAULT_CONFIG.git.areaSegmentDepth

  const matureCutoffSec = windowEndSec - reworkWindowSeconds
  const files = new Map()
  const metrics = {
    commitsInWindow: 0,
    addedAll: 0,
    reworkedAll: 0,
    addedMature: 0,
    reworkedMature: 0,
    reworkedByArea: new Map(),
  }

  let currentCommit = null
  let currentFile = null
  let pendingRenameFrom = null
  let pendingHunks = []

  const flushFile = () => {
    if (currentCommit && currentFile && pendingHunks.length > 0 && !isExcludedPath(currentFile)) {
      const existing = files.get(currentFile) ?? []
      files.set(
        currentFile,
        applyFileHunks(
          existing,
          pendingHunks,
          currentCommit,
          metrics,
          reworkWindowSeconds,
          isExcludedPath,
          areaSegmentDepth,
        ),
      )
    }

    pendingHunks = []
  }

  for (const line of rawGitLog.split('\n')) {
    const commitMatch = COMMIT_HEADER.exec(line)

    if (commitMatch) {
      flushFile()
      currentFile = null
      pendingRenameFrom = null

      const ts = Number(commitMatch[2])
      const inWindow = ts >= windowStartSec && ts <= windowEndSec
      currentCommit = { sha: commitMatch[1], ts, inWindow, mature: inWindow && ts <= matureCutoffSec }

      if (inWindow) {
        metrics.commitsInWindow += 1
      }

      continue
    }

    const diffMatch = DIFF_HEADER.exec(line)

    if (diffMatch) {
      flushFile()
      currentFile = diffMatch[2]
      pendingRenameFrom = null
      continue
    }

    const renameFromMatch = RENAME_FROM.exec(line)

    if (renameFromMatch) {
      pendingRenameFrom = renameFromMatch[1]
      continue
    }

    const renameToMatch = RENAME_TO.exec(line)

    if (renameToMatch) {
      const dest = renameToMatch[1]

      if (pendingRenameFrom && files.has(pendingRenameFrom)) {
        files.set(dest, files.get(pendingRenameFrom))
        files.delete(pendingRenameFrom)
      }

      currentFile = dest
      pendingRenameFrom = null
      continue
    }

    const hunkMatch = HUNK_HEADER.exec(line)

    if (hunkMatch && currentFile) {
      pendingHunks.push({
        filePath: currentFile,
        oldStart: Number(hunkMatch[1]),
        oldCount: hunkMatch[2] === undefined ? 1 : Number(hunkMatch[2]),
        newCount: hunkMatch[4] === undefined ? 1 : Number(hunkMatch[4]),
      })
    }
  }

  flushFile()

  const toPct = (num, den) => (den > 0 ? Number(((num / den) * 100).toFixed(1)) : null)

  return {
    windowDays: reworkWindowDays,
    commitsInWindow: metrics.commitsInWindow,
    matureCohort: {
      addedLines: metrics.addedMature,
      reworkedLines: metrics.reworkedMature,
      reworkRatePct: toPct(metrics.reworkedMature, metrics.addedMature),
      note: `Commits old enough to have completed the full ${reworkWindowDays}-day observation window`,
    },
    allCommits: {
      addedLines: metrics.addedAll,
      reworkedLines: metrics.reworkedAll,
      reworkRatePct: toPct(metrics.reworkedAll, metrics.addedAll),
    },
    topReworkedAreas: [...metrics.reworkedByArea.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, TOP_REWORKED_AREAS_LIMIT)
      .map(([area, reworkedLines]) => ({ area, reworkedLines })),
  }
}

export const collectGitRework = ({ ref, sinceIso, untilIso, cwd, config }) => {
  const reworkWindowDays = config?.git?.reworkWindowDays ?? REWORK_WINDOW_DAYS
  const isExcludedPath = createPathExclusionChecker(config?.pathExclusions)
  const windowStartSec = Math.floor(Date.parse(sinceIso) / 1000)
  const windowEndSec = Math.floor(Date.parse(untilIso) / 1000)

  try {
    const rawGitLog = execFileSync(
      'git',
      [
        'log',
        ref,
        '--first-parent',
        '--reverse',
        '--since',
        sinceIso,
        '--until',
        untilIso,
        '-M',
        '--unified=0',
        '--no-color',
        '--format=COMMIT|%H|%ct',
      ],
      { cwd, encoding: 'utf8', maxBuffer: GIT_MAX_BUFFER_BYTES },
    )

    return computeReworkFromGitLog(rawGitLog, windowStartSec, windowEndSec, {
      reworkWindowDays,
      isExcludedPath,
      areaSegmentDepth: config?.git?.areaSegmentDepth,
    })
  } catch (error) {
    return {
      windowDays: reworkWindowDays,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

export const isExcludedPath = createPathExclusionChecker()

export { createPathExclusionChecker }