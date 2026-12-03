# HANDOFF: VoiceDesk

Cập nhật: 03/12/2026. Phiên bản 0.1.0. Mục tiêu và đặc tả: `GOAL.md`. Bài học: `lessons.md`.

## 1. Tình trạng

| Hạng mục | Trạng thái |
|---|---|
| Máy chủ trên máy tính (truyền hình, chuột, phím, ghép nối, nhật ký) | Xong, có test |
| App trên điện thoại (PWA, ba bố cục, cử chỉ chạm, micro, bàn phím ảo, hộp xác nhận) | Xong, có kiểm tra đầu-cuối |
| Lệnh nói chạy ngay (mở app, thư mục, trang web, gõ, phím tắt, cuộn) | Xong, có test |
| Vòng lặp AI (Claude computer use, hỏi trước việc khó hoàn tác, nút Dừng) | Xong theo tài liệu API, **chưa chạy với Claude thật** |
| Cài đặt Windows (Setup.cmd, Start.cmd) | Xong, chạy trong GitHub Actions. Lần chạy đầu trên máy người dùng (03/12/2026) gặp Python cũ đứng trước trong PATH: đã sửa `Setup.cmd` tự tìm bản 3.12 trở lên, CI có ca thử riêng; chạy lại trên máy người dùng chưa xác nhận. Cổng 8765 trên máy đó do ứng dụng khác giữ: VoiceDesk nay tự chuyển cổng và nhớ lại (có test), chưa chạy trên máy người dùng |
| Lưu đăng nhập (ghép nối giữ qua tắt mở máy, khóa API nhập một lần bằng ApiKey.cmd, tự khởi động bằng Autostart.cmd) | Xong, có test và kiểm tra đầu-cuối; chưa chạy trên máy người dùng |
| Tài liệu tiếng Việt | Xong (`README.md`) |

## 2. Đã kiểm chứng và chưa kiểm chứng

**Đã chạy và đạt (Linux, màn hình ảo Xvfb):**
- `python -m pytest tests`: 144 đạt, 3 bỏ qua trên Python 3.13 (máy thử không có Tk; hai bài chỉ chạy trên Windows); 145 đạt, 2 bỏ qua trên Python 3.12 có Tk, gồm bài gõ tiếng Việt có dấu vào một cửa sổ thật.
- `node e2e/run.js`: 40/40. Trình duyệt giả lập điện thoại cảm ứng điều khiển một màn hình máy tính thử nghiệm qua máy chủ thật: ghép nối, hình, chạm đúng tọa độ, gõ có dấu, lệnh nói, cuộn, phóng to, hỏi xác nhận (bấm và nói), nút Dừng, ba bố cục.
- Lưu đăng nhập, trong 40 bước trên: tắt hẳn máy chủ rồi chạy lại (điện thoại tự kết nối bằng ghép nối cũ), mở lại app không kèm mã, nhập khóa API khi máy chủ đang chạy (điện thoại nhận biết sau dưới một giây, lệnh nhiều bước chạy được), bị tạm khóa vì người khác nhập sai 5 lần rồi tự vào lại.
- Khởi động thật `python -m voicedesk` với lệnh `tailscale` giả lập báo "chưa sẵn sàng" ở lần hỏi đầu: máy chủ tự thử lại, bật Serve, viết lại trang mã QR với địa chỉ dùng được từ xa. Nay là test tự động.
- Kiểm tra khóa với Claude API thật bằng một khóa giả: API từ chối, chương trình báo "không nhận khóa" và không lưu.

**Chưa kiểm chứng, cần thử trên máy thật:**
1. Vòng lặp AI với Claude API thật (cần khóa API). Test hiện dùng Claude giả lập trả lời theo đúng định dạng tài liệu.
2. Windows thật: gõ có dấu khi Unikey đang bật, màn hình tỉ lệ 125% hoặc 150%, mở app qua tìm kiếm Start.
3. Tailscale Serve thật: cú pháp `tailscale serve --bg 8765` lấy từ tài liệu, chưa chạy với Tailscale thật. Có thể cần bật HTTPS cho mạng và chạy quyền quản trị lần đầu.
4. Điện thoại gập thật: kích thước ba bố cục dùng số gần đúng (412x915, 768x840, 915x412). Nhận giọng nói tiếng Việt của Chrome chưa thử thật.
5. ApiKey.cmd với khóa thật trong cửa sổ lệnh thật: đường đọc khóa từ bộ nhớ tạm và đường dán ẩn chữ mới thử bằng đầu vào giả lập. Kiểm tra khóa đúng (Claude chấp nhận) chưa thử.
6. Nhận ra màn hình khóa trên Windows thật: phép kiểm tra (`OpenInputDesktop` trả về lỗi 5 khi desktop bảo mật đang hiện) chỉ thử được chiều "không khóa" trên máy Windows của GitHub Actions. Chiều "đang khóa" suy ra từ tài liệu Windows và từ lỗi người dùng gặp, chưa thử trên máy thật. Nếu không nhận ra, người dùng vẫn thấy hình cũ và lỗi cũ như trước.
7. Tự khởi động sau một lần khởi động lại Windows thật, và việc Chrome trên điện thoại giữ ghép nối qua nhiều ngày.

**Đã chạy và đạt trên GitHub Actions (03/12/2026, sau phần lưu đăng nhập):**
- Windows (Python 3.12 và 3.13): Setup.cmd và Start.cmd chạy được; 144 test đạt, 3 bỏ qua (hai bài dùng lệnh `tailscale` giả lập và một bài dành cho hệ khác). Có bài gõ tiếng Việt có dấu vào một cửa sổ thật bằng SendInput và bài chụp màn hình, di chuột thật.
- Windows, phần mới: `Autostart.cmd` bật rồi tắt được (tệp xuất hiện rồi biến mất trong thư mục Startup thử nghiệm); `ApiKey.cmd` chạy và từ chối đầu vào rỗng; **chạy chính tệp khởi động vừa tạo thì máy chủ lên thật** và trả lời ở cổng của nó.
- Linux (Python 3.12 và 3.13): 145 test đạt, 2 bỏ qua (hai bài chỉ dành cho Windows).
- Kiểm tra đầu-cuối điện thoại tới máy tính: 40/40.

Máy Windows của GitHub không có Unikey, dùng tỉ lệ màn hình 100%, và không khởi động lại giữa chừng, nên mục 2 và mục 6 ở danh sách "chưa kiểm chứng" vẫn còn nguyên.

## 3. Việc tiếp theo (theo thứ tự)

1. Trên máy tính Windows: làm theo README mục 3 (Setup.cmd, Tailscale, Start.cmd, quét QR).
2. Thử 5 việc không cần AI: xem hình, chạm mở một file, gõ một câu có dấu vào Notepad, nói "mở Outlook", nói "mở thư mục Tải xuống". Ghi lại việc nào sai.
3. Khởi động lại máy tính một lần, đăng nhập Windows, rồi mở app trên điện thoại: phải vào thẳng, không hỏi mã. Nếu không, ghi lại cửa sổ VoiceDesk có trên thanh tác vụ không.
4. Khi muốn dùng lệnh nhiều bước: tạo khóa API, bấm đúp `ApiKey.cmd` (README mục 5), thử trước với việc vô hại, ví dụ "mở Notepad và gõ ngày hôm nay".
5. Chỉ sau khi bước 4 ổn mới thử việc có gửi đi (thư, tin nhắn), và đọc kỹ hộp xác nhận.
6. Báo lại các lỗi gặp ở bước 2 đến 5 để sửa trong phiên sau.

## 4. Quyết định còn mở

| # | Câu hỏi | Hiện tại |
|---|---|---|
| 1 | Mã nguồn nằm ở đâu lâu dài | Tạm đặt trong thư mục `voicedesk/` trên một nhánh của kho PromptGate (kho công khai). Nên chuyển sang kho riêng, để riêng tư |
| 2 | Có cần tự khởi động cùng Windows | **Đã làm 03/12/2026** theo yêu cầu giữ đăng nhập qua các lần tắt mở máy: Setup.cmd hỏi một lần, `Autostart.cmd` bật tắt sau đó. Vẫn không chạy ẩn (cửa sổ thu nhỏ, tệp `.cmd` đọc được trong thư mục Startup). Chưa làm: tự đăng nhập Windows sau khi bật máy, vì đó là đánh đổi bảo mật để người dùng tự quyết |
| 3 | Màn hình khóa | Giới hạn vẫn còn: không làm bản dịch vụ hệ thống. Chạy thật trên máy người dùng (03/12/2026) cho thấy hậu quả: sau khi khóa, điện thoại hiện hình cũ kèm lỗi `SendInput was blocked` và không nhập được mật khẩu. Đã làm: nhận ra màn hình khóa (`workstation_locked` trong `actions.py`) và báo rõ lên điện thoại; "khóa máy" hỏi xác nhận trước. **Chờ người dùng quyết:** có làm dịch vụ chạy quyền hệ thống để nhập PIN từ xa không (cần quyền quản trị lúc cài, rủi ro bảo mật lớn hơn, không thử được ngoài máy thật) |
| 4 | Model AI mặc định | `claude-opus-5-5`. Có thể đổi sang model rẻ hơn sau khi đo chi phí thật |
| 5 | Mã hóa khóa API khi lưu | Hiện lưu văn bản thường trong `%APPDATA%\VoiceDesk` (chỉ tài khoản Windows đó đọc được). Có thể dùng Windows DPAPI để mã hóa theo tài khoản; chưa làm |

## 5. Chạy lại kiểm tra

```
pip install -r requirements-dev.txt
xvfb-run -a python -m pytest tests
cd e2e && npm install && npx playwright install chromium && cd ..
xvfb-run -a -s "-screen 0 1280x720x24" node e2e/run.js
```
