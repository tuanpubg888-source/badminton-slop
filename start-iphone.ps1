# Khởi chạy ShuttleTrack qua HTTPS trên mạng Wi-Fi nội bộ để mở trực tiếp trên iPhone XS Max
$ErrorActionPreference = "SilentlyContinue"

$ips = Get-NetIPAddress -AddressFamily IPv4 |
  Where-Object {
    $_.IPAddress -notlike "127.*" -and
    $_.IPAddress -notlike "169.254.*" -and
    $_.PrefixOrigin -ne "WellKnown"
  } |
  Select-Object -ExpandProperty IPAddress

Write-Host ""
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  ShuttleTrack — Badminton Rally Vision (iPhone XS Max)   " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "1. Dam bao iPhone XS Max va may tinh cung chung 1 mang Wi-Fi."
Write-Host "2. Mo Safari tren iPhone va truy cap dia chi HTTPS ben duoi:"
Write-Host ""
foreach ($ip in $ips) {
  Write-Host "   https://$($ip):5173" -ForegroundColor Green
}
Write-Host ""
Write-Host "3. Neu Safari canh bao chung chi noi bo: bam 'Hien chi tiet' -> 'Truy cap trang web nay'."
Write-Host "4. Bam nut Chia se -> 'Them vao MH chinh' de dung full-screen nhu app goc!"
Write-Host ""

npm run dev:https
