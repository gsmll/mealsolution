param(
  [Parameter(Mandatory = $true)]
  [string]$VideoPath,
  [Parameter(Mandatory = $true)]
  [string]$OutputDir,
  [int]$FrameCount = 45
)

$ErrorActionPreference = "Stop"

New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null

Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Editing.MediaClip, Windows.Media.Editing, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Editing.MediaComposition, Windows.Media.Editing, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Editing.VideoFramePrecision, Windows.Media.Editing, ContentType = WindowsRuntime] | Out-Null

$asyncOperationMethod = [System.WindowsRuntimeSystemExtensions].GetMethods() |
  Where-Object {
    $text = $_.ToString()
    $_.Name -eq 'AsTask' -and
    $_.IsGenericMethodDefinition -and
    $_.GetParameters().Count -eq 1 -and
    $text.Contains('IAsyncOperation') -and
    -not $text.Contains('IAsyncOperationWithProgress')
  } |
  Select-Object -First 1

if (-not $asyncOperationMethod) {
  throw "Could not locate WindowsRuntime AsTask(IAsyncOperation<T>) helper."
}

function Wait-AsyncOperation($Operation, [Type]$ResultType) {
  $task = $script:asyncOperationMethod.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
  $task.Wait()
  return $task.Result
}

$storageFile = Wait-AsyncOperation ([Windows.Storage.StorageFile]::GetFileFromPathAsync((Resolve-Path -LiteralPath $VideoPath).Path)) ([Windows.Storage.StorageFile])
$clip = Wait-AsyncOperation ([Windows.Media.Editing.MediaClip]::CreateFromFileAsync($storageFile)) ([Windows.Media.Editing.MediaClip])
$composition = [Windows.Media.Editing.MediaComposition]::new()
$clips = [System.Collections.Generic.IList[Windows.Media.Editing.MediaClip]]$composition.Clips
$clips.Add($clip)

$duration = $composition.Duration.TotalSeconds
if ($duration -le 0) {
  throw "Could not read video duration."
}

$count = [Math]::Max(1, $FrameCount)
$start = [Math]::Min(0.5, [Math]::Max(0, $duration * 0.01))
$end = [Math]::Max($start, $duration - 0.25)

for ($i = 0; $i -lt $count; $i++) {
  $seconds = if ($count -eq 1) {
    $duration / 2
  } else {
    $start + (($end - $start) * $i / ($count - 1))
  }

  $thumb = Wait-AsyncOperation `
    ($composition.GetThumbnailAsync(
      [TimeSpan]::FromSeconds([double]$seconds),
      720,
      1280,
      [Windows.Media.Editing.VideoFramePrecision]::NearestFrame
    )) `
    ([Windows.Storage.Streams.ImageStream])

  $outPath = Join-Path $OutputDir ("frame-{0:00}.jpg" -f ($i + 1))
  $inStream = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($thumb)
  $outStream = [System.IO.File]::Create((Resolve-Path -LiteralPath $OutputDir).Path + [System.IO.Path]::DirectorySeparatorChar + ("frame-{0:00}.jpg" -f ($i + 1)))
  try {
    $inStream.CopyTo($outStream)
  } finally {
    $outStream.Dispose()
    $inStream.Dispose()
    $thumb.Dispose()
  }

  Write-Output $outPath
}
