param(
  [Parameter(Mandatory=$true)][string]$Path,
  [Parameter(Mandatory=$true)][string]$Hex
)

Add-Type -AssemblyName System.Drawing

$img = [System.Drawing.Bitmap]::FromFile((Resolve-Path $Path).Path)
try {
  $g = [System.Drawing.Graphics]::FromImage($img)
  $color = [System.Drawing.ColorTranslator]::FromHtml($Hex)
  $brush = New-Object System.Drawing.SolidBrush $color
  $g.FillRectangle($brush, 0, 0, 150, 42)
  $brush.Dispose()
  $g.Dispose()
  $tmp = [System.IO.Path]::ChangeExtension($Path, 'tmp.png')
  $img.Save((Join-Path (Get-Location) $tmp), [System.Drawing.Imaging.ImageFormat]::Png)
} finally {
  $img.Dispose()
}
Move-Item -Force $tmp $Path
Write-Output "patched $Path with $Hex"
