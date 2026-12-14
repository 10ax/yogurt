import { _electron as electron } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const appDir = join(import.meta.dirname, '..')
const outDir = join(appDir, 'preview')
mkdirSync(outDir, { recursive: true })

const app = await electron.launch({
  args: [join(appDir, 'out/main/index.js')],
  env: {
    ...process.env,
    YOGURT_FAKE: '1',
    // the fake Mac calendar has events; the window chrome is still the real Windows one
    YOGURT_FAKE_PLATFORM: 'darwin',
    YOGURT_BACKGROUND: '0',
    YOGURT_SYSTEM_LANGUAGES: 'en-US',
    YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-agenda-window-')),
  },
})
try {
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.setViewportSize({ width: 1000, height: 700 })
  await app.evaluate(({ BrowserWindow, nativeTheme }) => {
    nativeTheme.themeSource = 'dark'
    const win = BrowserWindow.getAllWindows()[0]
    win.setTitleBarOverlay({ color: '#242425', symbolColor: '#E7E6EB', height: 52 })
    win.setBackgroundColor('#18191D')
    win.setPosition(20, 20)
    win.show()
    win.focus()
    win.setAlwaysOnTop(true)
  })
  await page.emulateMedia({ colorScheme: 'dark' })
  await app.evaluate(() => globalThis.__fake__.manyMeetings(6))
  await page.reload()
  await page.waitForTimeout(800)
  await page.getByTestId('past-note').filter({ hasText: 'Budget review' }).click()
  await page.waitForTimeout(800)
  const toggle = page.locator('#home-agenda-toggle')
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click()
  await app.evaluate(() => globalThis.__fake__.calendarEvents([]))
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.show()
    win.focus()
    win.setAlwaysOnTop(true)
  })
  await page.waitForTimeout(1500)

  const geometry = await app.evaluate(({ BrowserWindow, screen }) => ({
    bounds: BrowserWindow.getAllWindows()[0].getContentBounds(),
    scale: screen.getPrimaryDisplay().scaleFactor,
    screen: screen.getPrimaryDisplay().size,
  }))
  const pageState = await page.evaluate(() => ({ innerWidth, innerHeight, dpr: devicePixelRatio, dark: matchMedia('(prefers-color-scheme: dark)').matches }))
  console.log(JSON.stringify({ geometry, pageState }, null, 2))
  writeFileSync(join(outDir, 'geometry.json'), JSON.stringify({ geometry, pageState }, null, 2))
  await page.screenshot({ path: join(outDir, 'agenda-page.png') })

  // The screen, including the native window buttons that the page screenshot cannot see.
  const base64 = await app.evaluate(async ({ desktopCapturer, screen }) => {
    const display = screen.getPrimaryDisplay()
    const width = Math.round(display.size.width * display.scaleFactor)
    const height = Math.round(display.size.height * display.scaleFactor)
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height } })
    return sources[0]?.thumbnail.toPNG().toString('base64') ?? ''
  })
  if (base64) writeFileSync(join(outDir, 'screen.png'), Buffer.from(base64, 'base64'))

  // A second capture straight from the desktop, in case the compositor skips the overlay above.
  const ps = join(outDir, 'capture.ps1')
  writeFileSync(ps, `param([string]$out)
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
`)
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', ps, join(outDir, 'screen-powershell.png')], { stdio: 'inherit' })
  console.log('captured')
} finally {
  await app.close()
}
