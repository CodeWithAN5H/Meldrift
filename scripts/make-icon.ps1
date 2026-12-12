Add-Type -AssemblyName System.Drawing

# Renders the current Meldrift mark (two shards parted by a tilted rift) as a
# 1024px app icon. The mark is the same geometry as src/icons/MeldriftMark.tsx,
# scaled from its 32-unit viewBox. Run `npx tauri icon app-icon.png` afterwards
# to write every size in src-tauri/icons.

$size = 1024
$bmp = New-Object System.Drawing.Bitmap($size, $size)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.Clear([System.Drawing.Color]::Transparent)

# Obsidian tile with rounded corners.
$radius = 232
$d = $radius * 2
$tile = New-Object System.Drawing.Drawing2D.GraphicsPath
$tile.AddArc(0, 0, $d, $d, 180, 90)
$tile.AddArc($size - $d, 0, $d, $d, 270, 90)
$tile.AddArc($size - $d, $size - $d, $d, $d, 0, 90)
$tile.AddArc(0, $size - $d, $d, $d, 90, 90)
$tile.CloseFigure()
$bg = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 12, 16, 22))
$g.FillPath($bg, $tile)

# A little mint light in the upper half.
$haze = New-Object System.Drawing.Drawing2D.GraphicsPath
$haze.AddEllipse(110, -240, 820, 700)
$hazeBrush = New-Object System.Drawing.Drawing2D.PathGradientBrush($haze)
$hazeBrush.CenterColor = [System.Drawing.Color]::FromArgb(30, 46, 230, 197)
$hazeBrush.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 46, 230, 197))
$g.FillPath($hazeBrush, $haze)

# 32-unit marks mapped to the tile: point * 23 + 144.
function Point([double]$x, [double]$y) {
  return New-Object System.Drawing.PointF([float]($x * 23 + 144), [float]($y * 23 + 144))
}

$top = @((Point 16 5.4), (Point 26.6 14.9), (Point 5.4 16.1))
$bottom = @((Point 16 26.6), (Point 26.6 15.95), (Point 5.4 17.15))

$mintFrom = New-Object System.Drawing.PointF(512, 268)
$mintTo = New-Object System.Drawing.PointF(512, 514)
$mint = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
  $mintFrom,
  $mintTo,
  [System.Drawing.Color]::FromArgb(255, 124, 248, 226),
  [System.Drawing.Color]::FromArgb(255, 28, 183, 156)
)
$g.FillPolygon($mint, [System.Drawing.PointF[]]$top)

$indigoFrom = New-Object System.Drawing.PointF(512, 756)
$indigoTo = New-Object System.Drawing.PointF(512, 511)
$indigo = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
  $indigoFrom,
  $indigoTo,
  [System.Drawing.Color]::FromArgb(255, 139, 120, 255),
  [System.Drawing.Color]::FromArgb(255, 76, 54, 204)
)
$g.FillPolygon($indigo, [System.Drawing.PointF[]]$bottom)

$bmp.Save((Join-Path (Get-Location) 'app-icon.png'), [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
Write-Output 'icon written: app-icon.png'
