// Reproduce: sign in on the live site, hard-refresh, check whether the
// session survives (workspace) or the login screen appears.
// Run: node scripts/test-refresh-session.mjs [url]
import { chromium } from 'playwright-core'

const URL = process.argv[2] ?? 'https://lead-crm-by-kasim.vercel.app'
const EXE = process.env.LOCALAPPDATA + '\\ms-playwright\\chromium-1255\\chrome-win64\\chrome.exe'

const browser = await chromium.launch({ executablePath: EXE, headless: true })
const page = await browser.newPage()
page.on('console', (m) => {
  if (m.type() === 'error') console.log('console.error:', m.text().slice(0, 200))
})

await page.goto(URL, { waitUntil: 'networkidle' })
await page.waitForTimeout(2000)

// sign in
await page.fill('input[type="email"]', 'priya@syvaxia.com')
await page.fill('input[type="password"]', 'Counselor@2026')
await page.click('button[type="submit"]')
await page.waitForTimeout(4000)

const afterLogin = await page.textContent('body')
console.log('after login — workspace visible:', afterLogin.includes('Action Queue') || afterLogin.includes('All Leads'))
console.log('after login — login screen gone:', !afterLogin.includes('Welcome back'))

// inspect persistence cookies
const cookies = await page.context().cookies()
for (const c of cookies) {
  if (c.name.includes('insforge')) console.log(`cookie: ${c.name} @ ${c.domain} sameSite=${c.sameSite} httpOnly=${c.httpOnly}`)
}

// hard refresh
await page.reload({ waitUntil: 'networkidle' })
await page.waitForTimeout(5000)

const afterRefresh = await page.textContent('body')
const workspaceBack = afterRefresh.includes('Action Queue') || afterRefresh.includes('All Leads')
const loginShown = afterRefresh.includes('Welcome back') || afterRefresh.includes('Sign in')
console.log('after refresh — workspace visible:', workspaceBack)
console.log('after refresh — login screen shown:', loginShown)

// state check: which view is rendered
const h = await page.textContent('body')
const view = ['Action Queue', 'All Leads', 'Pipeline', 'My Calls'].find((v) => h.includes(v))
console.log('active view after refresh:', view ?? 'unknown')

await page.screenshot({ path: 'refresh-test.png', fullPage: false })
await browser.close()
process.exit(workspaceBack && !loginShown ? 0 : 1)
