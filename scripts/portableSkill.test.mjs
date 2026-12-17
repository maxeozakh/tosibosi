import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { collectSignals } from './collectSignals.mjs'
import { DEFAULT_CONFIG } from './config.mjs'
import { fetchProdDeploys } from './githubSignals.mjs'

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }))

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllEnvs()
})

it('ships the manifest and its runtime together at the install root', () => {
  const root = new URL('../', import.meta.url)
  const manifest = readFileSync(new URL('SKILL.md', root), 'utf8')
  expect(manifest).toMatch(/^---\nname: tosibosi\ndescription: .+\n---/)
  expect(manifest).not.toContain('disable-model-invocation')
  for (const file of ['scripts/collectSignals.mjs', 'scripts/exportPdf.mjs', 'quality-signals.config.example.json']) {
    expect(manifest).toContain(file)
    expect(existsSync(new URL(file, root))).toBe(true)
  }
})

it('uses the target checkout and its default branch without requiring Actions or Sentry', async () => {
  for (const key of ['QS_GIT_REF', 'QS_GITHUB_BRANCH', 'QS_WORKFLOW_FILE', 'QS_DEPLOY_JOB_NAME']) {
    vi.stubEnv(key, undefined)
  }
  const cwd = '/projects/other repo'
  execFileSync
    .mockReturnValueOnce(JSON.stringify({ nameWithOwner: 'example/service', defaultBranchRef: { name: 'trunk' } }))
    .mockReturnValueOnce(JSON.stringify({ data: { search: { nodes: [], pageInfo: { hasNextPage: false } } } }))
    .mockReturnValueOnce('')

  const report = await collectSignals([], cwd)
  expect(report.repo).toBe('example/service')
  expect(report.window.ref).toBe('origin/trunk')
  expect(report.deploys.count).toBeNull()
  expect(report.hardFloorCfr.ratePct).toBeNull()
  expect(report.sentry.status).toBe('skipped')
  expect(execFileSync).toHaveBeenCalledTimes(3)
  expect(execFileSync).toHaveBeenCalledWith('git', expect.arrayContaining(['origin/trunk']), expect.objectContaining({ cwd }))
  for (const [, , options] of execFileSync.mock.calls) {
    expect(options.cwd).toBe(cwd)
  }
})

describe('optional deployment verification', () => {
  const config = { ...DEFAULT_CONFIG.github, workflowFile: 'release.yml', deployJobName: 'Ship', defaultBranch: 'trunk' }
  const fetchDeploys = (overrides) =>
    fetchProdDeploys('example/service', '2026-09-01', '2026-10-01', '.', { ...config, ...overrides })
  const runs = JSON.stringify({
    workflow_runs: [1, 2].map((id) => ({ id, head_sha: 'abc', conclusion: 'success' })),
  })

  it('counts retried deployments once per verified SHA', () => {
    execFileSync.mockReturnValueOnce(runs).mockReturnValue(JSON.stringify({ jobs: [{ name: 'Ship', conclusion: 'success' }] }))
    expect(fetchDeploys()).toMatchObject({ count: 1, deployedShas: ['abc'], verified: true })
  })

  it('does not substitute successful CI runs when verification would exceed its limit', () => {
    execFileSync.mockReturnValueOnce(runs)
    expect(fetchDeploys({ deployJobVerifyRunLimit: 1 })).toMatchObject({ count: null, verified: false })
    expect(execFileSync).toHaveBeenCalledTimes(1)
  })

  it('leaves deployments unknown on an inaccessible workflow', () => {
    execFileSync.mockImplementationOnce(() => { throw new Error('404') })
    expect(fetchDeploys()).toMatchObject({ count: null, verified: false })
  })
})
