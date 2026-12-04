param(
  [string]$Dir = "assets-src\ww2",
  [string]$Out = "assets-src\ww2\_contact.jpg",
  [int]$Cols = 6,
  [int]$CellW = 320,
  [int]$CellH = 180,
  [int]$LabelH = 26
)

Add-Type -AssemblyName System.Drawing

$files = Get-ChildItem -Path $Dir -Filter *.jpg | Where-Object { $_.Name -ne "_contact.jpg" } | Sort-Object Name
$n = $files.Count
$rows = [math]::Ceiling($n / $Cols)
$W = $Cols * $CellW
$H = $rows * ($CellH + $LabelH)

$bmp = New-Object System.Drawing.Bitmap($W, $H)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::FromArgb(18, 20, 26))
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
$font = New-Object System.Drawing.Font("Consolas", 11)
$brush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(240, 240, 240))
$accent = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(139, 115, 85))

for ($i = 0; $i -lt $n; $i++) {
  $c = $i % $Cols
  $r = [math]::Floor($i / $Cols)
  $x = $c * $CellW
  $y = $r * ($CellH + $LabelH)

  $img = [System.Drawing.Image]::FromFile($files[$i].FullName)
  $scale = [math]::Min($CellW / $img.Width, $CellH / $img.Height)
  $dw = [int]($img.Width * $scale)
  $dh = [int]($img.Height * $scale)
  $dx = $x + [int](($CellW - $dw) / 2)
  $dy = $y + [int](($CellH - $dh) / 2)
  $g.DrawImage($img, $dx, $dy, $dw, $dh)
  $img.Dispose()

  $label = [System.IO.Path]::GetFileNameWithoutExtension($files[$i].Name)
  $g.DrawString($label, $font, $accent, ($x + 6), ($y + $CellH + 4))
}

$g.Dispose()
$bmp.Save((Join-Path (Get-Location) $Out), [System.Drawing.Imaging.ImageFormat]::Jpeg)
$bmp.Dispose()
Write-Output "wrote $Out  ($W x $H, $n images)"
