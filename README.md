# ShuttleTrack — Badminton Rally Vision

Ứng dụng theo dõi rally cầu lông thời gian thực bằng camera điện thoại, tối ưu chạy mượt trên **iPhone XS Max (A12 Bionic, iOS 15–18)**.

## Tính năng chính

- **Quét vạch sân & Hiệu chuẩn phối cảnh BWF (`13.4m × 6.1m`)**: Tự động quét vạch trắng bằng biến đổi Hough + đối chiếu lưới chuẩn BWF, hỗ trợ kéo 4 góc trực tiếp trên màn hình cảm ứng rồi khóa sân.
- **Nhận diện người chơi (Đánh đơn & Đánh đôi)**: Tự động nhận diện 2 VĐV (**Đơn**) hoặc 4 VĐV (**Đôi**) theo màu nền sân + chuyển động, chiếu vị trí chân xuống tọa độ thực trên sân.
- **Theo dõi quả cầu & Trail tối giản**: Phát hiện chuyển động 3 khung hình + bộ lọc Kalman có trọng lực; vệt quỹ đạo (`trail`) mỏng, mờ dần nhẹ nhàng, không rối mắt.
- **Đếm số lần chạm cầu & Tốc độ cầu (`km/h`)**: Phát hiện va chạm vợt theo đổi hướng vận tốc & gia tốc, tính tốc độ thực theo tỉ lệ mét/pixel từ homography sân.
- **Bảng tỉ số BWF 21 điểm**: Tự động gọi **TRONG / NGOÀI SÂN** theo biên **Đơn (`5.18m`)** hoặc **Đôi (`6.10m`)**, cộng điểm tự động cuối pha hoặc chạm trực tiếp để chỉnh tay.
- **Mini-map 2D góc màn hình**: Hiển thị sân tỉ lệ chuẩn BWF, vị trí VĐV, đường bay cầu và điểm rơi gần nhất (chạm để phóng to/thu gọn).
- **Giao diện tối giản 3 màu đồng nhất**: Charcoal `#0F1115`, Chalk White `#F4F6F8`, và Mint `#5EC29E`.

---

## Cách chạy trên iPhone XS Max

### Cách 1: Chạy ngay lập tức (PWA trên Safari — Không cần Mac / không cần cài app ngoài)

1. Kết nối máy tính và **iPhone XS Max** cùng một mạng Wi-Fi.
2. Trên máy tính Windows, chạy PowerShell trong thư mục dự án:
   ```powershell
   .\start-iphone.ps1
   ```
3. Mở **Safari** trên iPhone XS Max → nhập địa chỉ `https://<IP-máy-tính>:5173` hiện trên màn hình.
4. Nếu Safari hiện cảnh báo chứng chỉ nội bộ: chạm **Hiện chi tiết** → **Truy cập trang web này**.
5. Chạm nút **Chia sẻ (Share)** → **Thêm vào Màn hình chính (Add to Home Screen)** để mở toàn màn hình như ứng dụng iOS gốc (hỗ trợ chạy offline sau lần mở đầu tiên).

*(Gợi ý: Bạn cũng có thể deploy thư mục `dist/` miễn phí lên Vercel / Netlify / Cloudflare Pages để mở ở bất kỳ đâu qua 4G/5G mà không cần máy tính.)*

### Cách 2: Xuất file `.ipa` cài thẳng lên iPhone XS Max (qua Sideloadly / AltStore)

Vì hệ điều hành Windows không có bộ biên dịch Apple Xcode để đóng gói trực tiếp file `.ipa`, dự án đã cấu hình sẵn **Capacitor Native iOS (`ios/`)** (mục tiêu `iOS 15.0+`, kiến trúc `arm64`, đã cấp sẵn `NSCameraUsageDescription`) cùng workflow tự động build `.ipa` miễn phí trên GitHub Actions:

1. Đẩy thư mục dự án này lên một repository GitHub (công khai hoặc riêng tư).
2. Vào tab **Actions** → chọn workflow **Build iOS IPA (iPhone XS Max / iOS 15+)** → bấm **Run workflow**.
3. Sau ~3 phút, tải artifact **`ShuttleTrack-iOS-XS-Max.ipa`**.
4. Trên Windows, mở **Sideloadly** (hoặc **AltStore**), cắm cáp iPhone XS Max, kéo file `.ipa` vào để cài đặt.
5. Trên iPhone: vào **Cài đặt → Cài đặt chung → Quản lý VPN & Thiết bị** để Tin cậy (Trust) chứng chỉ.

---

## Lệnh phát triển

```bash
npm install        # Cài đặt thư viện
npm run dev        # Chạy local (mặc định mở chế độ Demo trên máy tính)
npm run dev:https  # Chạy HTTPS trong mạng LAN cho Safari iPhone
npm run build      # Build production vào dist/
npm test           # Chạy kiểm thử đơn vị CV & tính điểm
npm run cap:sync   # Đồng bộ bản build web vào project Xcode ios/
```
