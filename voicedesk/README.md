# VoiceDesk

Điều khiển máy tính Windows từ điện thoại: xem màn hình trực tiếp, chạm để nhấp, gõ chữ, và ra lệnh bằng giọng nói tiếng Việt. Giao diện có ba bố cục riêng cho điện thoại gập (màn ngoài, màn trong, cầm ngang).

| Màn ngoài | Hỏi trước khi gửi | Màn trong (mở ra) |
|---|---|---|
| ![Màn ngoài](docs/man-ngoai.png) | ![Hỏi xác nhận](docs/hoi-xac-nhan.png) | ![Màn trong](docs/man-trong.png) |

Ảnh trên chụp từ bài kiểm tra tự động (trình duyệt giả lập điện thoại điều khiển một màn hình máy tính thử nghiệm), không phải từ máy thật. Xem mục [Đã kiểm chứng đến đâu](#đã-kiểm-chứng-đến-đâu).

## 1. VoiceDesk làm được gì

| Việc | Cách làm | Cần AI |
|---|---|---|
| Xem màn hình máy tính trực tiếp | Mở app trên điện thoại | Không |
| Nhấp, nhấp đúp, nhấp phải, kéo thả, cuộn, phóng to | Chạm trên hình | Không |
| Gõ chữ có dấu, phím tắt (Ctrl C, Alt Tab, Win D...) | Nút **Bàn phím** | Không |
| Lệnh nói đơn giản: "mở Outlook", "mở thư mục Tải xuống", "tìm ... trên Google", "gõ ...", "nhấn control S" | Nút micro | Không |
| Lệnh nói nhiều bước: "trả lời thư mới nhất là 3 giờ chiều tôi họp", "mở file báo cáo trong thư mục này", "hỏi ChatGPT câu này rồi dán vào Word" | Nút micro | Có (Claude API, trả phí theo lượt dùng) |

Lệnh đơn giản chạy ngay trên máy tính, không tốn phí và không gửi gì ra ngoài. Lệnh nhiều bước do Claude nhìn ảnh màn hình rồi tự nhấp và gõ từng bước; phần này chỉ bật khi có khóa API (mục 5).

## 2. Cần chuẩn bị

| Thứ | Ghi chú |
|---|---|
| Máy tính Windows 10 hoặc 11 | Phải đang bật, đã đăng nhập và **không khóa màn hình** (xem Giới hạn) |
| Python 3.12 trở lên | Khuyên dùng 3.13. Setup.cmd sẽ chỉ cách cài nếu chưa có |
| Tailscale (miễn phí cho cá nhân) | Cài trên cả máy tính và điện thoại, đăng nhập cùng một tài khoản |
| Điện thoại Android có Chrome | Nhận giọng nói cần Chrome. Samsung Internet chưa hỗ trợ |
| Khóa Claude API | Chỉ cần nếu muốn dùng lệnh nhiều bước |

## 3. Cài đặt lần đầu (khoảng 10 phút)

1. **Chép thư mục `voicedesk`** này vào máy tính, ví dụ `D:\VoiceDesk`.
2. **Bấm đúp `Setup.cmd`.** Cửa sổ đen hiện ra, tải thư viện khoảng một phút, rồi báo "Xong". Nếu báo chưa có Python, làm theo hướng dẫn trên màn hình rồi chạy lại.
3. **Cài Tailscale** trên máy tính (tailscale.com/download) và trên điện thoại (CH Play, tìm "Tailscale"). Đăng nhập cùng một tài khoản ở cả hai nơi. Tailscale tạo một mạng riêng giữa các thiết bị của bạn, nhờ đó điện thoại ở ngoài vẫn thấy máy tính mà không phải mở cổng ra Internet.
4. **Bấm đúp `Start.cmd`.** Lần đầu, trình duyệt trên máy tính mở một trang có **mã QR**.
5. **Quét mã QR bằng camera điện thoại**, mở link bằng **Chrome**. Điện thoại vào thẳng màn hình máy tính.
6. Trong Chrome, bấm menu ba chấm, chọn **Thêm vào màn hình chính** (hoặc **Cài đặt ứng dụng**). Từ đó VoiceDesk có biểu tượng riêng và mở toàn màn hình.
7. Bấm nút micro lần đầu, Chrome hỏi quyền dùng micro: chọn **Cho phép**.

Nếu ở bước 4 Tailscale báo cần bật HTTPS: xem mục [Gỡ lỗi](#8-gỡ-lỗi).

## 4. Dùng hằng ngày

Trên máy tính: bấm đúp `Start.cmd` và **giữ cửa sổ đó mở**. Đóng cửa sổ (hoặc nhấn Ctrl+C) là tắt hẳn, điện thoại không điều khiển được nữa. VoiceDesk không chạy ẩn.

### Thao tác chạm

| Cử chỉ | Kết quả trên máy tính |
|---|---|
| Chạm một lần | Nhấp chuột trái |
| Chạm hai lần nhanh | Nhấp đúp |
| Giữ khoảng nửa giây | Nhấp phải |
| Giữ rồi kéo | Kéo thả |
| Vuốt hai ngón | Cuộn |
| Chạm hai ngón | Nhấp phải |
| Chụm hai ngón | Phóng to hoặc thu nhỏ hình (không ảnh hưởng máy tính) |
| Nút **Vừa khung** (góc trên) | Trở về xem toàn màn hình |

Trong **Cài đặt** có thể đổi sang kiểu **Bàn rê** (di ngón như touchpad), chọn chất lượng hình, ngôn ngữ giọng nói, bật đọc to câu trả lời, và chọn màn hình nếu máy tính có nhiều màn.

### Lệnh nói chạy ngay (không cần AI)

| Nói | Máy tính làm |
|---|---|
| "mở Outlook", "mở Chrome", "mở Excel", "mở Zalo" | Mở ứng dụng |
| "mở thư mục Tải xuống", "mở thư mục Tài liệu" | Mở thư mục |
| "mở trang youtube", "vào chatgpt", "mở claude" | Mở trang web |
| "tìm khách sạn Đà Nẵng trên google" | Tìm trên Google hoặc YouTube |
| "gõ Kính gửi anh chị" | Gõ đúng câu đó vào ô đang chọn |
| "nhấn enter", "nhấn control S", "bấm alt tab" | Nhấn phím hoặc tổ hợp phím |
| "sao chép", "dán", "chọn tất cả", "đóng cửa sổ", "tab mới" | Phím tắt quen thuộc |
| "cuộn xuống", "cuộn lên 3 lần" | Cuộn |
| "màn hình nền" | Thu hết cửa sổ (Win D) |
| "dừng" | Ngắt lệnh AI đang chạy |

Câu nào không khớp bảng trên sẽ được chuyển cho AI (nếu đã bật). Ví dụ "mở thư mục **này**" hay "nhấn nút Gửi" cần nhìn màn hình nên thuộc về AI.

### Xác nhận trước việc khó hoàn tác

Trước khi gửi thư, gửi tin nhắn, xóa, thanh toán, đăng bài hay việc tương tự, AI dừng lại và hiện hộp **Cần xác nhận** kèm nội dung sẽ làm. Bấm **Đồng ý** hoặc **Hủy**, hoặc bấm micro trong hộp và nói "đồng ý", "hủy". Không trả lời trong 2 phút thì coi như hủy. Nút **Dừng** luôn ngắt AI ngay lập tức.

Lưu ý: lớp xác nhận này dựa vào việc AI nhận ra hành động rủi ro, không phải bảo đảm tuyệt đối. Muốn chắc chắn hơn, đặt `"confirm": "always"` trong `config.json` để mọi bước của AI đều phải hỏi.

## 5. Bật AI (lệnh nhiều bước)

1. Tạo khóa API tại Claude Console (platform.claude.com), mục API Keys. Cần nạp tiền trước vào tài khoản API; khoản này tách riêng với gói Claude Pro hay Max.
2. Trên máy tính, mở thư mục `%APPDATA%\VoiceDesk` (dán dòng đó vào thanh địa chỉ của File Explorer).
3. Tạo tệp `api_key.txt`, dán khóa vào, lưu lại.
4. Tắt rồi chạy lại `Start.cmd`. Dòng "AI" trong cửa sổ sẽ chuyển sang trạng thái bật.

Cũng có thể dùng biến môi trường `ANTHROPIC_API_KEY` thay cho tệp. Không dán khóa vào chat, email hay ảnh chụp màn hình.

### Chi phí

Mỗi bước AI gửi một ảnh màn hình và nhận lại vài hành động. Theo bảng giá hiện tại của Claude Opus 5.5 (4 USD cho một triệu token đầu vào, 20 USD cho một triệu token đầu ra), ước tính một lệnh 5 đến 10 bước tốn khoảng 0,05 đến 0,30 USD. Đây là số ước tính từ bảng giá, chưa đo trên máy thật. Đặt hạn mức chi tiêu hằng tháng trong Claude Console để yên tâm.

| `model` trong config.json | Đặc điểm |
|---|---|
| `claude-opus-5-5` (mặc định) | Chính xác nhất khi thao tác màn hình |
| `claude-sonnet-5-5` | Giá khoảng một nửa |
| `claude-haiku-5-5` | Rẻ nhất, hợp việc đơn giản |

## 6. An toàn và riêng tư

| Điểm | Cách VoiceDesk xử lý |
|---|---|
| Ai kết nối được | Chỉ thiết bị trong mạng Tailscale của bạn, và phải có mã ghép nối 256 bit (nằm trong mã QR) |
| Đoán mã | Sai 5 lần thì khóa 1 phút, mỗi vòng sau khóa lâu gấp đôi (tối đa 15 phút) |
| Mở cổng ra Internet | Không. Máy chủ chỉ nghe ở `127.0.0.1`; Tailscale Serve chuyển tiếp qua HTTPS trong mạng riêng |
| Ảnh màn hình | Không lưu ra đĩa. Khi dùng lệnh AI, ảnh màn hình được gửi tới Claude API của Anthropic để xử lý |
| Giọng nói | Chrome chuyển giọng nói thành chữ bằng dịch vụ nhận dạng của Google |
| Nhật ký | `%APPDATA%\VoiceDesk\audit.jsonl` ghi lệnh, bước AI, câu trả lời xác nhận. Chữ gõ từ bàn phím ảo chỉ ghi số ký tự, không ghi nội dung |
| Mất điện thoại | Chạy `Start.cmd --new-token` để đổi mã, mọi điện thoại phải ghép lại. Nên gỡ thiết bị khỏi Tailscale luôn |
| Ghép thêm điện thoại | `Start.cmd --pair` |

Ai có điện thoại đã ghép nối (và mở được khóa điện thoại) là điều khiển được máy tính. Hãy đặt khóa màn hình cho điện thoại.

## 7. Tùy chỉnh (`%APPDATA%\VoiceDesk\config.json`)

Mở bằng Notepad, sửa, lưu, rồi chạy lại `Start.cmd`.

| Mục | Mặc định | Ý nghĩa |
|---|---|---|
| `apps` | `{}` | Tên gọi riêng cho ứng dụng: `{"phần mềm lễ tân": "C:\\PMS\\pms.exe"}` rồi nói "mở phần mềm lễ tân" |
| `folders` | `{}` | Tên gọi riêng cho thư mục: `{"báo cáo": "D:\\Reports"}` rồi nói "mở thư mục báo cáo" |
| `search_roots` | `[]` | Nơi tìm thêm khi nói tên một thư mục |
| `confirm` | `"risky"` | `"always"`: AI hỏi trước mọi bước |
| `model` | `"claude-opus-5-5"` | Model AI (bảng ở mục 5) |
| `max_steps` | `40` | Số bước tối đa cho một lệnh AI |
| `typing` | `"unicode"` | Đổi thành `"paste"` nếu chữ có dấu bị sai trong một ứng dụng nào đó |
| `monitor` | `1` | Màn hình mặc định |
| `fallbacks` | `true` | Cho phép API chuyển sang model dự phòng khi model chính từ chối |
| `port` | `8765` | Cổng nội bộ |

## 8. Gỡ lỗi

| Hiện tượng | Cách xử lý |
|---|---|
| Điện thoại báo "Đang tìm máy tính" mãi | Kiểm tra máy tính đang bật và cửa sổ Start.cmd còn mở; Tailscale đang bật ở cả hai máy |
| Start.cmd ghi "Từ điện thoại: chưa có" | Tailscale chưa cài hoặc chưa đăng nhập trên máy tính |
| Tailscale báo cần bật HTTPS | Lệnh in ra một đường link: mở link, bật HTTPS cho mạng của bạn, rồi chạy lại Start.cmd |
| Tailscale Serve báo thiếu quyền | Mở Command Prompt bằng "Run as administrator", chạy `tailscale serve --bg 8765` một lần |
| Bấm micro không có gì xảy ra | Mở bằng Chrome (không phải Samsung Internet), đã cho phép micro, và địa chỉ bắt đầu bằng `https://` |
| Hình đen hoặc đứng yên | Máy tính đang khóa màn hình hoặc đang ngủ |
| Nhấp không ăn vào một cửa sổ | Cửa sổ đó chạy quyền quản trị (UAC). VoiceDesk không điều khiển được loại này |
| Chữ có dấu bị sai | Đặt `"typing": "paste"` trong config.json |
| Báo "Không mở được cổng 8765" | VoiceDesk đang chạy sẵn ở một cửa sổ khác |

## 9. Giới hạn cần biết

- **Màn hình khóa:** VoiceDesk là chương trình thường, không phải dịch vụ hệ thống, nên không nhìn thấy và không gõ được vào màn hình khóa, màn hình đăng nhập hay hộp thoại UAC. Nếu Windows tự khóa sau vài phút, hãy tắt tự khóa và tắt chế độ ngủ khi cần điều khiển từ xa. Lệnh "khóa máy" sẽ khóa thật và không mở lại từ xa được.
- **Phải có người bật trước:** máy tính phải đang bật và Start.cmd đang chạy. Chưa có tính năng đánh thức máy từ xa.
- **Chưa có:** truyền âm thanh, chuyển tệp, đồng bộ clipboard, xem nhiều màn hình cùng lúc.
- **AI có thể nhấp nhầm.** Hãy nhìn màn hình khi AI làm việc và dùng nút Dừng khi cần.

## Đã kiểm chứng đến đâu

| Phần | Trạng thái |
|---|---|
| Ghép nối, truyền hình, chạm, gõ tiếng Việt, lệnh nói chạy ngay, hộp xác nhận, nút Dừng, ba bố cục màn hình | Đã chạy tự động: trình duyệt giả lập điện thoại cảm ứng điều khiển một màn hình máy tính thử nghiệm trên Linux (29 bước kiểm tra) |
| Bảo mật ghép nối, vòng lặp AI, máy chủ, bộ lệnh nói | Đã chạy tự động: hơn 100 bài test trên Linux; Windows chạy qua GitHub Actions |
| Vòng lặp AI với Claude thật | **Chưa.** Mới chạy với Claude giả lập theo đúng định dạng tài liệu API. Cần khóa API để thử thật |
| Máy Windows thật có Unikey, màn hình tỉ lệ 125% hoặc 150% | **Chưa** thử trên máy thật |
| Tailscale Serve thật | **Chưa.** Mới thử với lệnh `tailscale` giả lập |
| Samsung Z Fold thật, nhận giọng nói tiếng Việt của Chrome | **Chưa.** Kích thước màn hình dùng số gần đúng |

## Dành cho người phát triển

```
pip install -r requirements-dev.txt
xvfb-run -a python -m pytest tests            # Linux; trên Windows bỏ xvfb-run
cd e2e && npm install && npx playwright install chromium
xvfb-run -a -s "-screen 0 1280x720x24" node e2e/run.js
```

Cấu trúc: `voicedesk/server.py` (máy chủ, WebSocket), `screen.py` và `inputs.py` (chụp màn hình, chuột, phím), `intents.py` và `actions.py` (lệnh nói chạy ngay), `agent.py` (vòng lặp Claude computer use), `pairing.py` (Tailscale, mã QR), `web/` (app trên điện thoại). Mục tiêu gốc ở `GOAL.md`, tình trạng bàn giao ở `HANDOFF.md`.
