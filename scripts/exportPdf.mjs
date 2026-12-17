import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export function findChrome() {
  const home = homedir()
  const win = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean)
  const cached = (dir, match, tail) => {
    try {
      return readdirSync(dir)
        .filter((d) => match.test(d))
        .sort()
        .reverse()
        .map((d) => join(dir, d, ...tail))
    } catch {
      return []
    }
  }

  const candidates = [
    process.env.CHROME_PATH,
    ...['Google Chrome', 'Chromium', 'Microsoft Edge', 'Brave Browser'].flatMap((n) => [
      `/Applications/${n}.app/Contents/MacOS/${n}`,
      `${home}/Applications/${n}.app/Contents/MacOS/${n}`,
    ]),
    ...['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge', 'brave-browser'].flatMap((n) => [
      `/usr/bin/${n}`,
      `/snap/bin/${n}`,
      `/usr/local/bin/${n}`,
    ]),
    ...win.flatMap((d) => [
      join(d, 'Google/Chrome/Application/chrome.exe'),
      join(d, 'Microsoft/Edge/Application/msedge.exe'),
      join(d, 'BraveSoftware/Brave-Browser/Application/brave.exe'),
    ]),
    ...cached(join(home, 'Library/Caches/ms-playwright'), /^chromium-\d+/, [
      'chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium',
    ]),
    ...cached(join(home, 'Library/Caches/ms-playwright'), /^chromium-\d+/, [
      'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
    ]),
    ...cached(join(home, '.cache/ms-playwright'), /^chromium-\d+/, ['chrome-linux/chrome']),
    ...cached(join(process.env.LOCALAPPDATA ?? home, 'ms-playwright'), /^chromium-\d+/, [
      'chrome-win/chrome.exe',
    ]),
  ]

  return candidates.find((p) => p && existsSync(p)) ?? null
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const withPage = async (fn) => {
  const chrome = findChrome()

  if (!chrome) {
    throw new Error('No Chrome, Chromium, Edge, or Brave found. Set CHROME_PATH to the browser binary.')
  }

  const profile = mkdtempSync(join(tmpdir(), 'qs-pdf-'))
  const browser = spawn(
    chrome,
    [
      '--headless=new',
      '--use-mock-keychain',
      '--password-store=basic',
      `--user-data-dir=${profile}`,
      '--remote-debugging-pipe',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--hide-scrollbars',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
  )

  const input = browser.stdio[3]
  const output = browser.stdio[4]
  const pending = new Map()
  const waiters = new Map()
  let id = 0
  let buf = []

  output.on('data', (chunk) => {
    let from = 0

    for (let at = chunk.indexOf(0); at >= 0; at = chunk.indexOf(0, from)) {
      buf.push(chunk.subarray(from, at))
      const msg = JSON.parse(Buffer.concat(buf).toString('utf8'))
      buf = []
      from = at + 1

      if (msg.method) {
        const w = waiters.get(msg.method)

        if (w) {
          waiters.delete(msg.method)
          w.forEach((f) => f())
        }
      }

      if (msg.id === undefined) {
        continue
      }

      const p = pending.get(msg.id)

      if (!p) {
        continue
      }

      pending.delete(msg.id)

      if (msg.error) {
        p.fail(new Error(msg.error.message))
      } else {
        p.ok(msg.result ?? {})
      }
    }

    buf.push(chunk.subarray(from))
  })

  let session
  const raw = (method, params = {}, sessionId) =>
    new Promise((ok, fail) => {
      pending.set(++id, { ok, fail })
      input.write(`${JSON.stringify({ id, method, params, sessionId })}\0`)
    })
  const send = (method, params = {}) => raw(method, params, session)
  const events = (method) => new Promise((ok) => waiters.set(method, [...(waiters.get(method) ?? []), ok]))

  try {
    const { targetId } = await raw('Target.createTarget', { url: 'about:blank' })
    session = (await raw('Target.attachToTarget', { targetId, flatten: true })).sessionId
    await send('Page.enable')
    await send('Runtime.enable')

    return await fn(send, events)
  } finally {
    browser.kill()
    await sleep(300)

    try {
      rmSync(profile, { recursive: true, force: true })
    } catch {
      // ignore cleanup errors
    }
  }
}

const navigate = async (send, events, url) => {
  const loaded = events('Page.loadEventFired')
  const { errorText } = await send('Page.navigate', { url })
  if (errorText) {
    throw new Error(`Cannot open report: ${errorText}`)
  }
  let timer
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Timed out loading the report')), 30_000)
    })
    await Promise.race([loaded, timeout])
  } finally {
    clearTimeout(timer)
  }
}

export const exportPdfFromHtmlFile = async (htmlPath, pdfPath) => {
  const absHtml = resolve(htmlPath)
  const absPdf = resolve(pdfPath)
  const url = pathToFileURL(absHtml).href

  const pdfBase64 = await withPage(async (send, events) => {
    await navigate(send, events, url)
    await sleep(600)

    const { data } = await send('Page.printToPDF', {
      printBackground: true,
      preferCSSPageSize: true,
      marginTop: 0,
      marginBottom: 0,
      marginLeft: 0,
      marginRight: 0,
    })

    return data
  })

  writeFileSync(absPdf, Buffer.from(pdfBase64, 'base64'))

  return absPdf
}

if (existsSync(process.argv[1]) && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const html = process.argv[2]
  const pdf = process.argv[3]

  if (!html || !pdf) {
    process.stderr.write('Usage: node exportPdf.mjs <input.html> <output.pdf>\n')
    process.exit(1)
  }

  exportPdfFromHtmlFile(html, pdf)
    .then((out) => {
      process.stderr.write(`Wrote ${out}\n`)
    })
    .catch((error) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
      process.exitCode = 1
    })
}