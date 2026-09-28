# One JSON line per frame: every line of text Windows OCR reads, with its position.
# Used by tests/asr/operator-truth.mjs. Frames are named by index; -Start is the first frame's second.
#   powershell -File tests/asr/ocr-frames.ps1 -Dir <frames> -Out <file.jsonl> -Start <seconds>
param([string]$Dir, [string]$Out, [int]$Start)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); [void]$task.Wait(-1); $task.Result }
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
$utf8 = New-Object System.Text.UTF8Encoding $false
$writer = New-Object System.IO.StreamWriter($Out, $true, $utf8)
try {
  Get-ChildItem $Dir -File | Sort-Object Name | ForEach-Object {
    $idx = [int]($_.BaseName)
    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($_.FullName)) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    try {
      $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
      $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
      $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
      $lines = @($result.Lines | ForEach-Object {
        $r = $_.Words | ForEach-Object { $_.BoundingRect }
        $x = ($r | Measure-Object -Property X -Minimum).Minimum
        $y = ($r | Measure-Object -Property Y -Minimum).Minimum
        $h = ($r | Measure-Object -Property Height -Maximum).Maximum
        [ordered]@{ t = $_.Text; x = [int]$x; y = [int]$y; h = [int]$h }
      })
      $row = [ordered]@{ at = $Start + 2 * $idx; lines = $lines }
      $writer.WriteLine(($row | ConvertTo-Json -Compress -Depth 4))
    } finally { $stream.Dispose() }
  }
} finally { $writer.Close() }
