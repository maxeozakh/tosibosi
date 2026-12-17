import { describe, expect, it } from 'vitest'

import { createPathExclusionChecker, loadConfig } from './config.mjs'

describe('createPathExclusionChecker', () => {
  it('honors custom suffix rules', () => {
    const check = createPathExclusionChecker({ exact: [], prefixes: [], suffixes: ['.snap'], underPrefixes: [] })

    expect(check('tests/__snapshots__/x.snap')).toBe(true)
    expect(check('src/index.ts')).toBe(false)
  })
})

describe('loadConfig', () => {
  it('applies QS_* environment overrides', () => {
    const prev = {
      branch: process.env.QS_GITHUB_BRANCH,
      job: process.env.QS_DEPLOY_JOB_NAME,
    }

    process.env.QS_GITHUB_BRANCH = 'release'
    process.env.QS_DEPLOY_JOB_NAME = 'Promote'

    const config = loadConfig('/tmp/nonexistent-config-dir')

    expect(config.github.defaultBranch).toBe('release')
    expect(config.github.deployJobName).toBe('Promote')

    if (prev.branch === undefined) {
      delete process.env.QS_GITHUB_BRANCH
    } else {
      process.env.QS_GITHUB_BRANCH = prev.branch
    }

    if (prev.job === undefined) {
      delete process.env.QS_DEPLOY_JOB_NAME
    } else {
      process.env.QS_DEPLOY_JOB_NAME = prev.job
    }
  })
})