import { readFileSync } from 'node:fs'
import path from 'node:path'

export const DEFAULT_CONFIG = {
  git: {
    defaultRef: null,
    reworkWindowDays: 14,
    areaSegmentDepth: 3,
  },
  pathExclusions: {
    exact: ['pnpm-lock.yaml', 'package-lock.json', 'package-lock.yaml', 'yarn.lock'],
    suffixes: ['.gen.ts', '.svg'],
    prefixes: [],
    underPrefixes: [{ prefix: 'src/', suffixes: ['.json'] }],
  },
  github: {
    defaultBranch: null,
    workflowFile: null,
    deployJobName: null,
    verifyDeployJob: true,
    deployJobVerifyRunLimit: 40,
    ticketIdPattern: '[A-Z][A-Z0-9]+-\\d+',
    largePrLocThreshold: 500,
    xlPrLocThreshold: 1000,
    fastApprovalSeconds: 300,
  },
  sentry: {
    org: null,
    project: null,
    environment: 'production',
    maxPages: 3,
    issueSearchQuery: 'level:error !automated:true !online:false',
  },
}

const mergeDeep = (base, extra) => {
  const out = { ...base }

  for (const [key, value] of Object.entries(extra ?? {})) {
    if (value && typeof value === 'object' && !Array.isArray(value) && base[key] && typeof base[key] === 'object') {
      out[key] = mergeDeep(base[key], value)
    } else if (value !== undefined) {
      out[key] = value
    }
  }

  return out
}

const readJsonConfig = (configPath) => {
  try {
    return JSON.parse(readFileSync(configPath, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null
    }
    throw new Error(`Cannot read ${configPath}: ${error.message}`)
  }
}

const applyEnvOverrides = (config) => {
  const next = structuredClone(config)

  if (process.env.QS_GIT_REF) {
    next.git.defaultRef = process.env.QS_GIT_REF
  }

  if (process.env.QS_GITHUB_BRANCH) {
    next.github.defaultBranch = process.env.QS_GITHUB_BRANCH
  }

  if (process.env.QS_WORKFLOW_FILE) {
    next.github.workflowFile = process.env.QS_WORKFLOW_FILE
  }

  if (process.env.QS_DEPLOY_JOB_NAME) {
    next.github.deployJobName = process.env.QS_DEPLOY_JOB_NAME
  }

  if (process.env.QS_VERIFY_DEPLOY_JOB !== undefined) {
    next.github.verifyDeployJob = /^(1|true|yes)$/i.test(process.env.QS_VERIFY_DEPLOY_JOB)
  }

  if (process.env.QS_TICKET_PATTERN) {
    next.github.ticketIdPattern = process.env.QS_TICKET_PATTERN
  }

  if (process.env.SENTRY_ORG) {
    next.sentry.org = process.env.SENTRY_ORG
  }

  if (process.env.SENTRY_PROJECT) {
    next.sentry.project = process.env.SENTRY_PROJECT
  }

  if (process.env.QS_SENTRY_ENV) {
    next.sentry.environment = process.env.QS_SENTRY_ENV
  }

  if (process.env.QS_FAST_APPROVAL_SECONDS) {
    next.github.fastApprovalSeconds = Number(process.env.QS_FAST_APPROVAL_SECONDS)
  }

  return next
}

export const loadConfig = (cwd = process.cwd()) => {
  const fileConfig = readJsonConfig(path.join(cwd, 'quality-signals.config.json'))

  return applyEnvOverrides(mergeDeep(DEFAULT_CONFIG, fileConfig ?? {}))
}

export const createPathExclusionChecker = (pathExclusions) => {
  const rules = pathExclusions ?? DEFAULT_CONFIG.pathExclusions

  return (filePath) => {
    if (!filePath) {
      return true
    }

    if (rules.exact?.includes(filePath)) {
      return true
    }

    for (const prefix of rules.prefixes ?? []) {
      if (filePath.startsWith(prefix)) {
        return true
      }
    }

    for (const suffix of rules.suffixes ?? []) {
      if (filePath.endsWith(suffix)) {
        return true
      }
    }

    for (const rule of rules.underPrefixes ?? []) {
      if (filePath.startsWith(rule.prefix)) {
        for (const suffix of rule.suffixes ?? []) {
          if (filePath.endsWith(suffix)) {
            return true
          }
        }
      }
    }

    return false
  }
}