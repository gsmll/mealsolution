param(
  [Parameter(Mandatory = $true)]
  [string]$VideoPath,
  [Parameter(Mandatory = $true)]
  [string]$OutputDir,
  [int]$FrameCount = 60,
  [double[]]$SeekSeconds
)

$ErrorActionPreference = "Stop"

New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null

Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase

$media = New-Object System.Windows.Media.MediaPlayer
$uri = New-Object System.Uri($VideoPath)
$media.Open($uri)

$opened = $false
$media.add_MediaOpened({ $script:opened = $true })
$media.add_MediaFailed({ param($sender, $args) throw $args.ErrorException })

for ($i = 0; $i -lt 80 -and -not $opened; $i++) {
  [System.Windows.Threading.Dispatcher]::CurrentDispatcher.Invoke(
    [Action]{},
    [System.Windows.Threading.DispatcherPriority]::Background
  )
  Start-Sleep -Milliseconds 100
}

if (-not $opened) {
  throw "Timed out opening video."
}

$duration = if ($media.NaturalDuration.HasTimeSpan) { $media.NaturalDuration.TimeSpan.TotalSeconds } else { 20 }
$width = [Math]::Max(1, $media.NaturalVideoWidth)
$height = [Math]::Max(1, $media.NaturalVideoHeight)

$timestamps = New-Object 'System.Collections.Generic.List[double]'
if ($SeekSeconds -and $SeekSeconds.Count -gt 0) {
  foreach ($second in $SeekSeconds) {
    $timestamps.Add([double]$second)
  }
} else {
  $count = [Math]::Max(1, $FrameCount)
  if ($count -eq 1) {
    $timestamps.Add([double]([Math]::Max(0, $duration / 2)))
  } else {
    $start = [Math]::Min(1, [Math]::Max(0, $duration * 0.02))
    $end = [Math]::Max($start, $duration - 0.5)
    for ($i = 0; $i -lt $count; $i++) {
      $timestamps.Add([double]($start + (($end - $start) * $i / ($count - 1))))
    }
  }
}
$index = 0

foreach ($timestamp in $timestamps) {
  $index += 1
  $media.Position = [TimeSpan]::FromSeconds([double]$timestamp)
  $media.Play()
  Start-Sleep -Milliseconds 350
  $media.Pause()
  Start-Sleep -Milliseconds 150

  $visual = New-Object System.Windows.Media.DrawingVisual
  $context = $visual.RenderOpen()
  $rect = New-Object System.Windows.Rect(0, 0, $width, $height)
  $context.DrawVideo($media, $rect)
  $context.Close()

  $bitmap = New-Object System.Windows.Media.Imaging.RenderTargetBitmap(
    $width,
    $height,
    96,
    96,
    [System.Windows.Media.PixelFormats]::Pbgra32
  )
  $bitmap.Render($visual)

  $encoder = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
  $encoder.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
  $outPath = Join-Path $OutputDir ("frame-{0:00}.png" -f $index)
  $stream = [System.IO.File]::Create($outPath)
  try {
    $encoder.Save($stream)
  } finally {
    $stream.Dispose()
  }

  Write-Output $outPath
}

$media.Close()
