/**
 * Drawing a presentation's slides with PowerPoint itself.
 *
 * Nothing else draws a PowerPoint slide the way PowerPoint does: the fonts,
 * the theme effects, SmartArt, the picture crops. So where PowerPoint is
 * installed — most church PCs — each slide is exported from it as a picture
 * and that picture is the slide. Where it is not, the importer builds editable
 * slides from the file instead (see `pptx.ts`).
 *
 * On Windows, driven over COM from PowerShell, with the file opened read-only
 * and no window, so the operator sees nothing and the file is never written.
 * On a Mac, over AppleScript (pptx-mac.ts). If the
 * import started PowerPoint it closes it again; one the operator already had
 * open is left exactly as it was.
 */
import { spawn, execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { log } from '../../log'
import { renderWithPowerPointMac } from './pptx-mac'

/*
 * Paths arrive through the environment rather than the command line, so a
 * file called "Pastor's sermon (final).pptx" needs no quoting at all.
 */
const SCRIPT = `
$ErrorActionPreference = 'Stop'
$src = $env:AS_PPTX_SRC; $out = $env:AS_PPTX_OUT
$w = [int]$env:AS_PPTX_W
try { $app = New-Object -ComObject PowerPoint.Application } catch { Write-Output 'NOPOWERPOINT'; exit 3 }
$pres = $null
try {
  # ReadOnly, not Untitled, no window.
  $pres = $app.Presentations.Open($src, -1, 0, 0)
  # The deck's own shape, so a 4:3 deck is not stretched to 16:9.
  $h = [int][Math]::Round($w * $pres.PageSetup.SlideHeight / $pres.PageSetup.SlideWidth)
  # An old .ppt is read through a .pptx copy of itself (24 = the Open XML format).
  if ($env:AS_PPTX_COPY) { $pres.SaveCopyAs($env:AS_PPTX_COPY, 24) }
  $n = $pres.Slides.Count
  Write-Output "SLIDES $n"
  for ($i = 1; $i -le $n; $i++) {
    $slide = $pres.Slides.Item($i)
    $file = Join-Path $out ('slide{0:D4}.png' -f $i)
    $slide.Export($file, 'PNG', $w, $h)
    $hidden = if ($slide.SlideShowTransition.Hidden) { 1 } else { 0 }
    Write-Output "SLIDE $i $hidden"
  }
  Write-Output 'DONE'
} catch {
  Write-Output ('FAILED ' + $_.Exception.Message)
  exit 4
} finally {
  if ($pres) { $pres.Close(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($pres) }
  if ($env:AS_PPTX_QUIT -eq '1' -and $app.Presentations.Count -eq 0) { $app.Quit() }
  [void][Runtime.InteropServices.Marshal]::ReleaseComObject($app)
}
`

/** How long PowerPoint may go without drawing a slide before it is given up on. */
const STALL_MS = 90_000

export interface OfficeRender {
  /** One picture per slide, in the deck's order, hidden slides included. */
  images: string[]
  hidden: boolean[]
}

/** PowerPoint is there but could not draw the slides; what the operator can allow so it can, if anything. */
export interface OfficeProblem {
  fix: string | null
}

/** Whether PowerPoint is running now, so an import that started it can close it. */
const powerPointRunning = (): Promise<boolean> =>
  new Promise((resolve) => {
    execFile('tasklist', ['/FI', 'IMAGENAME eq POWERPNT.EXE', '/NH'], { windowsHide: true }, (err, stdout) =>
      resolve(!err && /POWERPNT\.EXE/i.test(stdout))
    )
  })

/**
 * Exports every slide of `file` as a PNG `width` wide, as tall as the deck's
 * shape makes it, into `outDir` — and, given `copyTo`, saves a .pptx copy of
 * the deck there too, which is how an old .ppt is read.
 *
 * Resolves to null when there is no PowerPoint to ask, or it could not open
 * the file — the caller builds the slides itself then. `onSlide` hears each
 * slide as it is drawn, for a progress count on a long deck.
 */
export const renderWithPowerPoint = async (
  file: string,
  outDir: string,
  width: number,
  onSlide?: (done: number, total: number) => void,
  copyTo?: string
): Promise<OfficeRender | OfficeProblem | null> => {
  // What a church PC without Office does, on one that has it: the suite drives both.
  if (process.env.AUTOSERMON_NO_POWERPOINT === '1') return null
  if (process.platform === 'darwin') {
    // An old .ppt is read through a .pptx copy, which only the Windows route makes.
    if (copyTo) return null
    const drawn = await renderWithPowerPointMac(file, outDir, width, onSlide)
    if (!drawn || 'images' in drawn) return drawn
    log.info(`pptx: drawing with PowerPoint did not work (${drawn.detail}); building the slides instead`)
    return { fix: drawn.fix ?? null }
  }
  if (process.platform !== 'win32') return null
  const wasRunning = await powerPointRunning()

  return new Promise((resolve) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT],
      {
        windowsHide: true,
        env: {
          ...process.env,
          AS_PPTX_SRC: file,
          AS_PPTX_OUT: outDir,
          AS_PPTX_W: String(width),
          AS_PPTX_COPY: copyTo ?? '',
          AS_PPTX_QUIT: wasRunning ? '0' : '1'
        }
      }
    )
    let total = 0
    const hidden: boolean[] = []
    let failure = ''
    let buffered = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      watch()
      buffered += chunk
      const lines = buffered.split(/\r?\n/)
      buffered = lines.pop() ?? ''
      for (const line of lines) {
        const slides = /^SLIDES (\d+)/.exec(line)
        if (slides) total = Number(slides[1])
        const slide = /^SLIDE (\d+) ([01])/.exec(line)
        if (slide) {
          hidden[Number(slide[1]) - 1] = slide[2] === '1'
          onSlide?.(Number(slide[1]), total)
        }
        if (line.startsWith('FAILED ')) failure = line.slice(7)
        if (line.startsWith('NOPOWERPOINT')) failure = 'PowerPoint is not installed'
      }
    })

    /*
     * A dialog PowerPoint raises with no window to show it in — a damaged
     * file, a password — would hold the import for ever. So it has a minute
     * and a half to say something, again after every slide, and then it is
     * stopped — PowerPoint too, but only if this started it.
     */
    let timer: ReturnType<typeof setTimeout>
    const watch = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        failure = 'PowerPoint stopped answering'
        child.kill()
        if (!wasRunning) execFile('taskkill', ['/F', '/IM', 'POWERPNT.EXE'], { windowsHide: true }, () => undefined)
      }, STALL_MS)
    }
    watch()

    child.on('error', (err) => {
      clearTimeout(timer)
      log.warn('pptx: PowerShell could not be started', err)
      resolve(null)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code !== 0 || total === 0) {
        if (failure) log.info(`pptx: drawing with PowerPoint did not work (${failure}); building the slides instead`)
        resolve(null)
        return
      }
      const images: string[] = []
      for (let i = 1; i <= total; i += 1) images.push(join(outDir, `slide${String(i).padStart(4, '0')}.png`))
      if (!images.every((p) => existsSync(p)) || (copyTo && !existsSync(copyTo))) {
        log.warn('pptx: PowerPoint finished without drawing every slide')
        resolve(null)
        return
      }
      resolve({ images, hidden: images.map((_, i) => hidden[i] ?? false) })
    })
  })
}
