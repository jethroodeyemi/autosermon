/**
 * Drawing a presentation's slides with PowerPoint on a Mac.
 *
 * On Windows PowerPoint is driven over COM (pptx-office.ts). A Mac has no
 * COM, and an import there built editable slides even with PowerPoint
 * installed: "imported without PowerPoint" (8 Oct). Here PowerPoint is asked
 * over AppleScript to save the deck as a PDF, which it draws exactly as it
 * shows it, and each PDF page is then drawn as a picture by macOS itself
 * (PDFKit, from JavaScript for Automation): sharp at any width, where
 * PowerPoint's own picture export is the size of the page in points.
 *
 * Office for Mac is sandboxed: it opens and saves without asking only inside
 * its own container, so the deck is copied there and the PDF is written
 * there. Hidden slides are shown in that copy, so every slide has its page;
 * which were hidden is reported, and nothing is saved back.
 *
 * No Electron here, so the drawing can be tested on its own.
 */
import { tr } from '../../../shared/i18n'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'

export const POWERPOINT_MAC = '/Applications/Microsoft PowerPoint.app'

/** PowerPoint's own temporary folder, inside its sandbox container. */
const powerPointTmp = (): string => join(homedir(), 'Library', 'Containers', 'com.microsoft.Powerpoint', 'Data', 'tmp')

/**
 * Opens the copy, shows its hidden slides in it, saves it as a PDF and closes
 * it unsaved; quits PowerPoint if it was not already running. Prints
 * "SLIDES <n> <flags>", a 1 for each slide that was hidden.
 */
export const SAVE_PDF_SCRIPT = `on run argv
  set src to item 1 of argv
  set deckName to item 2 of argv
  set pdfPath to item 3 of argv
  set wasRunning to application "Microsoft PowerPoint" is running
  with timeout of 900 seconds
    tell application "Microsoft PowerPoint"
      open (POSIX file src)
      set pres to presentation deckName
      set n to count of slides of pres
      set flags to ""
      repeat with i from 1 to n
        set t to slide show transition of slide i of pres
        if hidden of t then
          set flags to flags & "1"
          set hidden of t to false
        else
          set flags to flags & "0"
        end if
      end repeat
      save pres in (POSIX file pdfPath) as save as PDF
      close pres saving no
      if not wasRunning then quit
    end tell
  end timeout
  return "SLIDES " & n & " " & flags
end run`

/**
 * Draws each page of a PDF as a PNG `width` pixels wide, on white, named
 * slide0001.png… in `out`. Prints "PAGE <i>" as each is written (to stderr,
 * where JavaScript for Automation logs) and returns "PAGES <n>".
 */
export const RASTERIZE_SCRIPT = `ObjC.import('AppKit')
ObjC.import('PDFKit')
function run(argv) {
  var pdf = argv[0], out = argv[1], width = parseInt(argv[2], 10)
  var doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(pdf))
  if (doc.isNil()) return 'FAILED the PDF could not be read'
  var n = doc.pageCount
  for (var i = 0; i < n; i++) {
    var rep = $.NSPDFImageRep.imageRepWithData(doc.pageAtIndex(i).dataRepresentation)
    var bounds = rep.bounds
    var w = width
    var h = Math.round(width * bounds.size.height / bounds.size.width)
    var bmp = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, w, h, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0)
    var rect = { origin: { x: 0, y: 0 }, size: { width: w, height: h } }
    $.NSGraphicsContext.saveGraphicsState
    $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(bmp))
    $.NSColor.whiteColor.set
    $.NSRectFill(rect)
    rep.drawInRect(rect)
    $.NSGraphicsContext.restoreGraphicsState
    var png = bmp.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $())
    var name = 'slide' + ('000' + (i + 1)).slice(-4) + '.png'
    if (!png.writeToFileAtomically(out + '/' + name, true)) return 'FAILED could not write ' + name
    console.log('PAGE ' + (i + 1))
  }
  return 'PAGES ' + n
}`

/**
 * Why PowerPoint could not draw the slides: `detail` for the log, and `fix`,
 * when there is one, for the operator: the setting that lets it.
 */
export interface MacProblem {
  detail: string
  fix?: string
}

/** What a script printed, or why it failed; `onLine` hears its log as it comes. */
const osascript = (
  args: string[],
  timeoutMs: number,
  onLine?: (line: string) => void
): Promise<{ out: string; error: string | null }> =>
  new Promise((resolve) => {
    const child = execFile('/usr/bin/osascript', args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      const said = String(stderr ?? '').trim().split(/\r?\n/).filter((l) => l && !/^PAGE \d+$/.test(l))
      resolve({ out: String(stdout ?? '').trim(), error: err ? said.join(' ') || err.message : null })
    })
    if (onLine) {
      let buffered = ''
      child.stderr?.on('data', (chunk: Buffer | string) => {
        buffered += String(chunk)
        const lines = buffered.split(/\r?\n/)
        buffered = lines.pop() ?? ''
        for (const line of lines) onLine(line)
      })
    }
  })

/** "SLIDES 12 000100000000" as how many slides there are and which were hidden. */
export const readSlideFlags = (out: string): { total: number; hidden: boolean[] } | null => {
  const m = /SLIDES (\d+) ?([01]*)/.exec(out)
  if (!m) return null
  const total = Number(m[1])
  const flags = m[2] ?? ''
  if (!(total > 0) || flags.length !== total) return null
  return { total, hidden: [...flags].map((f) => f === '1') }
}

/**
 * Draws the PDF's pages as PNGs in `outDir`; their paths in order, or why not.
 */
export const rasterizePdf = async (
  pdf: string,
  outDir: string,
  width: number,
  onPage?: (page: number) => void
): Promise<{ images: string[] } | MacProblem> => {
  const ran = await osascript(['-l', 'JavaScript', '-e', RASTERIZE_SCRIPT, pdf, outDir, String(width)], 600_000, (line) => {
    const page = /^PAGE (\d+)$/.exec(line.trim())
    if (page) onPage?.(Number(page[1]))
  })
  if (ran.error) return { detail: `macOS could not draw the PDF (${ran.error})` }
  const pages = /^PAGES (\d+)$/.exec(ran.out)
  if (!pages) return { detail: ran.out.replace(/^FAILED /, '') || 'macOS drew nothing' }
  const images = Array.from({ length: Number(pages[1]) }, (_, i) => join(outDir, `slide${String(i + 1).padStart(4, '0')}.png`))
  if (!images.every((p) => existsSync(p))) return { detail: 'macOS did not draw every page' }
  return { images }
}

export interface MacRender {
  images: string[]
  hidden: boolean[]
}

/**
 * Every slide of `file` as a PNG `width` wide in `outDir`, drawn by
 * PowerPoint, with which were hidden; or, when that cannot be done, why not.
 * Null when PowerPoint is not installed.
 */
export const renderWithPowerPointMac = async (
  file: string,
  outDir: string,
  width: number,
  onSlide?: (done: number, total: number) => void
): Promise<MacRender | MacProblem | null> => {
  if (!existsSync(POWERPOINT_MAC)) return null
  let work: string | null = null
  try {
    await mkdir(powerPointTmp(), { recursive: true })
    work = await mkdtemp(join(powerPointTmp(), 'autosermon-'))
  } catch (err) {
    return {
      detail: `PowerPoint’s folder could not be used (${(err as Error).message})`,
      fix: tr(
        'PowerPoint could not draw the slides. Allow AutoSermon in System Settings → Privacy & Security → App Management, then import it again.'
      )
    }
  }
  try {
    const deckName = `deck${extname(file).toLowerCase() || '.pptx'}`
    const deck = join(work, deckName)
    const pdf = join(work, 'deck.pdf')
    await copyFile(file, deck)

    const saved = await osascript(['-e', SAVE_PDF_SCRIPT, deck, deckName, pdf], 960_000)
    if (saved.error) {
      // -1743: the operator has not let AutoSermon control PowerPoint (Privacy & Security → Automation).
      const denied = /-1743|not allowed|not authori[sz]ed/i.test(saved.error)
      return {
        detail: `PowerPoint could not save the slides (${saved.error})`,
        ...(denied
          ? {
              fix: tr(
                'PowerPoint could not draw the slides. Allow AutoSermon to control Microsoft PowerPoint in System Settings → Privacy & Security → Automation, then import it again.'
              )
            }
          : {})
      }
    }
    const flags = readSlideFlags(saved.out)
    if (!flags || !existsSync(pdf)) return { detail: `PowerPoint did not save the slides (${saved.out || 'nothing printed'})` }

    const drawn = await rasterizePdf(pdf, outDir, width, (page) => onSlide?.(page, flags.total))
    if ('detail' in drawn) return drawn
    if (drawn.images.length !== flags.total) {
      return { detail: `PowerPoint saved ${drawn.images.length} pages for ${flags.total} slides` }
    }
    return { images: drawn.images, hidden: flags.hidden }
  } finally {
    if (work) await rm(work, { recursive: true, force: true }).catch(() => undefined)
  }
}
