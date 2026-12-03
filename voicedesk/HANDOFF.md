# HANDOFF: VoiceDesk

Cập nhật: 03/12/2026. Phiên bản 0.1.0. Mục tiêu và đặc tả: `GOAL.md`. Bài học: `lessons.md`.

## 1. Tình trạng

| Hạng mục | Trạng thái |
|---|---|
| Máy chủ trên máy tính (truyền hình, chuột, phím, ghép nối, nhật ký) | Xong, có test |
| App trên điện thoại (PWA, ba bố cục, cử chỉ chạm, micro, bàn phím ảo, hộp xác nhận) | Xong, có kiểm tra đầu-cuối |
| Lệnh nói chạy ngay (mở app, thư mục, trang web, gõ, phím tắt, cuộn) | Xong, có test |
| Vòng lặp AI (Claude computer use, hỏi trước việc khó hoàn tác, nút Dừng) | Xong theo tài liệu API, **chưa chạy với Claude thật** |
| Cài đặt Windows (Setup.cmd, Start.cmd) | Xong, chạy trong GitHub Actions; chưa chạy trên máy người dùng |
| Tài liệu tiếng Việt | Xong (`README.md`) |

## 2. Đã kiểm chứng và chưa kiểm chứng

**Đã chạy và đạt (Linux, màn hình ảo Xvfb):**
- `python -m pytest tests`: 112 đạt, 1 bỏ qua trên Python 3.13 (máy thử không có Tk); 113 đạt trên Python 3.12 có Tk, gồm bài gõ tiếng Việt có dấu vào một cửa sổ thật.
- `node e2e/run.js`: 29/29. Trình duyệt giả lập điện thoại cảm ứng điều khiển một màn hình máy tính thử nghiệm qua máy chủ thật: ghép nối, hình, chạm đúng tọa độ, gõ có dấu, lệnh nói, cuộn, phóng to, hỏi xác nhận (bấm và nói), nút Dừng, ba bố cục.
- Khởi động thật `python -m voicedesk` với lệnh `tailscale` giả lập: in bảng trạng thái, tạo trang mã QR.

**Chưa kiểm chứng, cần thử trên máy thật:**
1. Vòng lặp AI với Claude API thật (cần khóa API). Test hiện dùng Claude giả lập trả lời theo đúng định dạng tài liệu.
2. Windows thật: gõ có dấu khi Unikey đang bật, màn hình tỉ lệ 125% hoặc 150%, mở app qua tìm kiếm Start.
3. Tailscale Serve thật: cú pháp `tailscale serve --bg 8765` lấy từ tài liệu, chưa chạy với Tailscale thật. Có thể cần bật HTTPS cho mạng và chạy quyền quản trị lần đầu.
4. Điện thoại gập thật: kích thước ba bố cục dùng số gần đúng (412x915, 768x840, 915x412). Nhận giọng nói tiếng Việt của Chrome chưa thử thật.

**Đã chạy và đạt trên GitHub Actions (03/12/2026):**
- Windows (Python 3.12 và 3.13): Setup.cmd và Start.cmd chạy được; 112 test đạt, 1 bỏ qua (bài dùng lệnh `tailscale` giả lập chỉ chạy trên Linux). Có bài gõ tiếng Việt có dấu vào một cửa sổ thật bằng SendInput và bài chụp màn hình, di chuột thật.
- Linux (Python 3.12 và 3.13): 113 test đạt.
- Kiểm tra đầu-cuối điện thoại tới máy tính: 29/29.

Máy Windows của GitHub không có Unikey và dùng tỉ lệ màn hình 100%, nên mục 2 ở danh sách "chưa kiểm chứng" vẫn còn nguyên.

## 3. Việc tiếp theo (theo thứ tự)

1. Trên máy tính Windows: làm theo README mục 3 (Setup.cmd, Tailscale, Start.cmd, quét QR).
2. Thử 5 việc không cần AI: xem hình, chạm mở một file, gõ một câu có dấu vào Notepad, nói "mở Outlook", nói "mở thư mục Tải xuống". Ghi lại việc nào sai.
3. Nếu muốn dùng lệnh nhiều bước: tạo khóa API, đặt vào `api_key.txt` (README mục 5), thử trước với việc vô hại, ví dụ "mở Notepad và gõ ngày hôm nay".
4. Chỉ sau khi bước 3 ổn mới thử việc có gửi đi (thư, tin nhắn), và đọc kỹ hộp xác nhận.
5. Báo lại các lỗi gặp ở bước 2 đến 4 để sửa trong phiên sau.

## 4. Quyết định còn mở

| # | Câu hỏi | Hiện tại |
|---|---|---|
| 1 | Mã nguồn nằm ở đâu lâu dài | Tạm đặt trong thư mục `voicedesk/` trên một nhánh của kho PromptGate (kho công khai). Nên chuyển sang kho riêng, để riêng tư |
| 2 | Có cần tự khởi động cùng Windows | Chưa làm, vì yêu cầu là không chạy ẩn. Có thể thêm lối tắt Start.cmd vào thư mục Startup |
| 3 | Màn hình khóa | **Đã chốt 03/12/2026:** chấp nhận giới hạn này, không làm bản dịch vụ hệ thống. Vẫn cần để máy không ngủ khi muốn điều khiển từ xa |
| 4 | Model AI mặc định | `claude-opus-5-5`. Có thể đổi sang model rẻ hơn sau khi đo chi phí thật |

## 5. Chạy lại kiểm tra

```
pip install -r requirements-dev.txt
xvfb-run -a python -m pytest tests
cd e2e && npm install && npx playwright install chromium && cd ..
xvfb-run -a -s "-screen 0 1280x720x24" node e2e/run.js
```
