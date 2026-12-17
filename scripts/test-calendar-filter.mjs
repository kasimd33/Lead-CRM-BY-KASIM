// Verify the LeadsGrid calendar date filter: open, inspect markers,
// pick a day with leads, confirm the table filters; pick an empty day.
import { chromium } from 'playwright-core'

const URL = process.argv[2] ?? 'http://localhost:3000'
const EXE = process.env.LOCALAPPDATA + '\\ms-playwright\\chromium-1255\\chrome-win64\\chrome.exe'

const browser = await chromium.launch({ executablePath: EXE, headless: true })
const page = await browser.newPage()
await page.goto(URL, { waitUntil: 'networkidle' })
await page.waitForTimeout(2000)

await page.fill('input[type="email"]', 'priya@syvaxia.com')
await page.fill('input[type="password"]', 'Counselor@2026')
await page.click('button[type="submit"]')
await page.waitForTimeout(4000)

// go to All Leads
const leadsTab = page.locator('nav button', { hasText: 'All Leads' })
await leadsTab.click()
await page.waitForTimeout(1000)

const totalBefore = await page.locator('span.num.text-\\[13px\\]').first().textContent()
console.log('leads before filter:', totalBefore)

// open the Date popover (targeted via title, avoids substring matches)
await page.locator('button[title="Filter leads by date"]').click()
await page.waitForTimeout(600)

const popVisible = await page.locator('text=/Shows leads with follow-up/').isVisible()
console.log('calendar popover opens:', popVisible)

// marked days (have leads) are styled with primary-soft bg — count them
const markedCount = await page.locator('button[title*="leads present"]').count()
console.log('days marked with leads:', markedCount)

// click a marked day
if (markedCount > 0) {
  await page.locator('button[title*="leads present"]').first().click()
  await page.waitForTimeout(800)
  const afterPick = await page.locator('span.num.text-\\[13px\\]').first().textContent()
  console.log('leads after picking a marked day:', afterPick, '(should be >0 and < before)')

  // switch field to Date added
  await page.locator('button[title="Filter leads by date"]').click()
  await page.waitForTimeout(400)
  await page.locator('button[role="tab"]', { hasText: 'Date added' }).click()
  await page.locator('button[title*="leads present"]').first().click()
  await page.waitForTimeout(800)
  console.log('date-added mode filters too:', await page.locator('span.num.text-\\[13px\\]').first().textContent())

  // clear
  await page.locator('button[title="Filter leads by date"]').click()
  await page.waitForTimeout(400)
  await page.locator('button', { hasText: 'Clear' }).first().click()
  await page.waitForTimeout(500)
  console.log('after clear:', await page.locator('span.num.text-\\[13px\\]').first().textContent(), '(should equal', totalBefore + ')')
}

await page.screenshot({ path: 'calendar-test.png' })
await browser.close()
console.log('done')
