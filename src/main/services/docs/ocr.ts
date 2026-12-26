/**
 * Reading the words in a picture, with the recogniser Windows ships.
 *
 * A church's sermon deck is often pictures: slides designed in Canva or an
 * image generator, text and photograph flattened into one JPEG per slide. The
 * file holds no words at all, so there was nothing to put in a slide's notes
 * and nothing to follow the sermon by — the 27 Sep sermon deck was fifteen
 * such slides and a name. The words are right there on the picture, and
 * Windows has read text in pictures, offline, since Windows 10.
 *
 * Driven from Windows PowerShell 5.1, which can reach the Windows Runtime; one
 * process reads a whole deck, a few hundred milliseconds a slide. Where there
 * is no recogniser — another system, or no OCR language installed — the answer
 * is simply that nothing could be read, and the import goes on without it.
 */
import { spawn } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { log } from '../../log'

/*
 * The list of pictures and the answers go through files, so no path needs
 * quoting on a command line and no text passes through a console code page.
 */
const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
})[0]
function Await($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); [void]$task.Wait(-1); $task.Result }
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $engine) { Write-Output 'NOENGINE'; exit 3 }
$max = [Windows.Media.Ocr.OcrEngine]::MaxImageDimension
$utf8 = New-Object System.Text.UTF8Encoding $false
$i = 0
foreach ($path in [IO.File]::ReadAllLines($env:AS_OCR_LIST, $utf8)) {
  if (-not $path) { continue }
  $i++
  try {
    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    try {
      $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
      if ($decoder.PixelWidth -gt $max -or $decoder.PixelHeight -gt $max) { Write-Output "SKIP $i"; continue }
      $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
      $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
      # Each line with the height of its tallest word, which is how big it is set.
      $text = ($result.Lines | ForEach-Object {
        $h = ($_.Words | ForEach-Object { $_.BoundingRect.Height } | Measure-Object -Maximum).Maximum
        "{0}\`t{1}" -f [int]$h, $_.Text
      }) -join "\`n"
      [IO.File]::WriteAllText((Join-Path $env:AS_OCR_OUT "$i.txt"), $text, $utf8)
      Write-Output "READ $i"
    } finally { $stream.Dispose() }
  } catch { Write-Output ("FAILED $i " + $_.Exception.Message) }
}
Write-Output 'DONE'
`

/** What was read off one picture. */
export interface PictureWords {
  /** Every line, top to bottom. */
  text: string
  /**
   * The line set largest, which is what the picture is headed — not the first
   * line, which on a church's flyers is nearly always its logo.
   */
  headline: string
}

/**
 * The words Windows reads in each picture, by path; a picture it could not
 * read is left out. Null when there is no recogniser to ask.
 */
export const readPictures = async (paths: string[], workDir: string): Promise<Map<string, PictureWords> | null> => {
  if (process.platform !== 'win32' || paths.length === 0) return null
  if (process.env.AUTOSERMON_NO_OCR === '1') return null
  const list = join(workDir, 'ocr-list.txt')
  await writeFile(list, paths.join('\n'), 'utf8')

  const code = await new Promise<number | null>((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT], {
      windowsHide: true,
      env: { ...process.env, AS_OCR_LIST: list, AS_OCR_OUT: workDir }
    })
    let failures = 0
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      for (const line of chunk.split(/\r?\n/)) {
        if (line.startsWith('FAILED ')) failures += 1
        if (line.startsWith('NOENGINE')) log.info('ocr: Windows has no text recogniser for this user\'s languages')
      }
    })
    // Half a second a picture is typical; a minute and a half more is patience.
    const timer = setTimeout(() => child.kill(), 90_000 + paths.length * 5_000)
    child.on('error', (err) => {
      clearTimeout(timer)
      log.warn('ocr: PowerShell could not be started', err)
      resolve(null)
    })
    child.on('close', (exit) => {
      clearTimeout(timer)
      if (failures) log.warn(`ocr: ${failures} of ${paths.length} pictures could not be read`)
      resolve(exit)
    })
  })
  if (code !== 0) return null

  const out = new Map<string, PictureWords>()
  for (const [i, path] of paths.entries()) {
    try {
      const lines = (await readFile(join(workDir, `${i + 1}.txt`), 'utf8'))
        .split('\n')
        .map((row) => {
          const tab = row.indexOf('\t')
          return { size: Number(row.slice(0, tab)) || 0, text: row.slice(tab + 1).trim() }
        })
        .filter((line) => line.text)
      if (!lines.length) continue
      /*
       * The largest line, with the lines beside it set the same size: a heading
       * set over three lines — "Introduction: / The Car Is / Running, Sir!" —
       * is one heading. A line of under four letters is a logo mark, not one;
       * in Chinese, Japanese and Korean two characters are a word.
       */
      const enough = (text: string): boolean => (text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)?.length ?? 0) >= 2 || (text.match(/\p{L}/gu)?.length ?? 0) >= 4
      const candidates = lines.map((line, at) => ({ ...line, at })).filter((l) => enough(l.text))
      const top = [...candidates].sort((a, b) => b.size - a.size)[0]
      let headline = lines[0]!.text
      if (top) {
        // Within a quarter: a word with a descender ("Running,") measures taller than its neighbours.
        const alike = (at: number): boolean => (lines[at]?.size ?? 0) >= top.size * 0.75
        let from = top.at
        let to = top.at
        while (from > 0 && alike(from - 1)) from -= 1
        while (to < lines.length - 1 && alike(to + 1)) to += 1
        headline = lines.slice(from, to + 1).map((l) => l.text).join(' ')
      }
      out.set(path, { text: lines.map((l) => l.text).join('\n'), headline })
    } catch {
      /* not read: nothing recognisable, or the picture failed */
    }
  }
  return out
}
