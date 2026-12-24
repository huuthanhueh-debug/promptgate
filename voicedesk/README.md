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
| Khóa Claude API | Chỉ cần nếu muốn dùng lệnh nhiều bước. **Nhập sau lúc nào cũng được** (mục 5) |

## 3. Cài đặt lần đầu (khoảng 10 phút)

1. **Chép thư mục `voicedesk`** này vào máy tính, ví dụ `D:\VoiceDesk`.
2. **Bấm đúp `Setup.cmd`.** Cửa sổ đen hiện ra, tải thư viện khoảng một phút. Cuối bước này cửa sổ hỏi có muốn VoiceDesk **tự chạy mỗi khi đăng nhập Windows** không: nhấn Enter để bật (đổi lại sau bằng `Autostart.cmd`). Nếu báo chưa có Python, làm theo hướng dẫn trên màn hình rồi chạy lại.
3. **Cài Tailscale** trên máy tính (tailscale.com/download) và trên điện thoại (CH Play, tìm "Tailscale"). Đăng nhập cùng một tài khoản ở cả hai nơi. Tailscale tạo một mạng riêng giữa các thiết bị của bạn, nhờ đó điện thoại ở ngoài vẫn thấy máy tính mà không phải mở cổng ra Internet.
4. **Bấm đúp `Start.cmd`.** Lần đầu, trình duyệt trên máy tính mở một trang có **mã QR**.
5. **Quét mã QR bằng camera điện thoại**, mở link bằng **Chrome**. Điện thoại vào thẳng màn hình máy tính.
6. Trong Chrome, bấm menu ba chấm, chọn **Thêm vào màn hình chính** (hoặc **Cài đặt ứng dụng**). Từ đó VoiceDesk có biểu tượng riêng và mở toàn màn hình.
7. Bấm nút micro lần đầu, Chrome hỏi quyền dùng micro: chọn **Cho phép**.

Nếu ở bước 4 Tailscale báo cần bật HTTPS: xem mục [Gỡ lỗi](#8-gỡ-lỗi).

## 4. Dùng hằng ngày

Trên máy tính: bấm đúp `Start.cmd` và **giữ cửa sổ đó mở**. Đóng cửa sổ (hoặc nhấn Ctrl+C) là tắt hẳn, điện thoại không điều khiển được nữa. VoiceDesk không chạy ẩn: nếu đã bật tự khởi động, mỗi lần đăng nhập Windows nó tự mở trong một cửa sổ thu nhỏ trên thanh tác vụ.

### Lưu đăng nhập: ghép một lần, nhập khóa một lần

Tắt máy tính, khởi động lại, đóng app trên điện thoại hay mất mạng đều **không làm mất đăng nhập**. Khi máy tính bật lại, điện thoại tự kết nối, không phải quét mã lần nữa.

| Thứ được lưu | Lưu ở đâu | Chỉ mất khi |
|---|---|---|
| Ghép nối điện thoại | Trong Chrome trên điện thoại, và `config.json` trên máy tính | Bấm **Quên thiết bị này** trong Cài đặt của app, xóa dữ liệu Chrome, hoặc chạy `Start.cmd --new-token` |
| Khóa Claude API | `%APPDATA%\VoiceDesk\api_key.txt` trên máy tính | Tự xóa tệp đó, hoặc nhập khóa khác bằng `ApiKey.cmd` |
| Tự khởi động cùng Windows | Một tệp nhỏ `VoiceDesk.cmd` trong thư mục Startup của bạn | Chạy `Autostart.cmd` để tắt |

Để máy tính bật lên là dùng được ngay mà không cần ai ngồi trước máy, làm một lần bốn việc sau:

1. **Tự khởi động VoiceDesk:** bấm đúp `Autostart.cmd` (bấm lần nữa là tắt). Nếu đã chọn bật ở bước Setup thì bỏ qua.
2. **Tailscale trên máy tính không tự đăng xuất:** vào trang quản trị Tailscale (login.tailscale.com), mục Machines, mở menu của máy tính và chọn **Disable key expiry**. Mặc định Tailscale bắt đăng nhập lại sau 180 ngày.
3. **Tailscale trên điện thoại luôn bật:** vào Cài đặt Android, mục VPN, chọn Tailscale và bật **VPN luôn bật** (Always-on VPN). Cũng nên chọn Disable key expiry cho điện thoại như ở việc 2.
4. **Windows:** tắt chế độ ngủ khi cắm điện. Sau khi khởi động lại, Windows dừng ở màn hình đăng nhập cho tới khi có người đăng nhập; VoiceDesk chỉ chạy sau bước đó (xem Giới hạn).

Ghép nối lưu theo từng trình duyệt: đã quét mã bằng Chrome thì luôn mở bằng Chrome (hoặc biểu tượng VoiceDesk đã cài từ Chrome).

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
| "khóa máy" | Hỏi lại trước (hộp **Cần xác nhận**), vì điện thoại không mở khóa lại được. Chỉ đồng ý khi đang ngồi trước máy |

Câu nào không khớp bảng trên sẽ được chuyển cho AI (nếu đã bật). Ví dụ "mở thư mục **này**" hay "nhấn nút Gửi" cần nhìn màn hình nên thuộc về AI.

### Xác nhận trước việc khó hoàn tác

Trước khi gửi thư, gửi tin nhắn, xóa, thanh toán, đăng bài hay việc tương tự, AI dừng lại và hiện hộp **Cần xác nhận** kèm nội dung sẽ làm. Bấm **Đồng ý** hoặc **Hủy**, hoặc bấm micro trong hộp và nói "đồng ý", "hủy". Không trả lời trong 2 phút thì coi như hủy. Nút **Dừng** luôn ngắt AI ngay lập tức.

Lưu ý: lớp xác nhận này dựa vào việc AI nhận ra hành động rủi ro, không phải bảo đảm tuyệt đối. Muốn chắc chắn hơn, đặt `"confirm": "always"` trong `config.json` để mọi bước của AI đều phải hỏi.

## 5. Bật AI (lệnh nhiều bước)

Phần này làm lúc nào cũng được, kể cả khi VoiceDesk đang chạy. Chưa có khóa thì mọi thứ khác vẫn dùng bình thường.

1. Tạo khóa API tại Claude Console (platform.claude.com), mục API Keys. Cần nạp tiền trước vào tài khoản API; khoản này tách riêng với gói Claude Pro hay Max.
2. Bấm nút sao chép khóa trong Claude Console.
3. Trên máy tính, bấm đúp **`ApiKey.cmd`**. Chương trình thấy khóa vừa sao chép và hỏi có dùng không: nhấn Enter. (Nếu không thấy, dán khóa vào rồi nhấn Enter; chữ không hiện ra khi dán, đó là để giữ kín.)
4. Chương trình hỏi Claude xem khóa có dùng được không, rồi lưu lại. Khóa sai thì không lưu và cho nhập lại.

**Chỉ nhập một lần.** Khóa nằm trong `%APPDATA%\VoiceDesk\api_key.txt` và được dùng lại sau mỗi lần tắt mở máy. VoiceDesk đang chạy tự nhận khóa sau vài giây, không cần khởi động lại; trên điện thoại, dòng trạng thái hết chữ "chưa bật AI". Muốn đổi khóa: chạy lại `ApiKey.cmd`. Muốn gỡ khóa: xóa tệp `api_key.txt`.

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
| Khóa Claude API | Lưu dạng văn bản thường trong thư mục dữ liệu riêng của tài khoản Windows của bạn, không mã hóa. Ai đăng nhập được vào tài khoản Windows đó là đọc được. Khóa không bao giờ gửi sang điện thoại và không ghi vào nhật ký. Đặt hạn mức chi tiêu trong Claude Console |
| Tự khởi động | Chỉ bật khi bạn chọn. Là một tệp `.cmd` đọc được trong thư mục Startup của riêng bạn, mở cửa sổ nhìn thấy được; không cài dịch vụ, không cần quyền quản trị |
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
| `port` | `8765` | Cổng nội bộ. Nếu cổng này đang có chương trình khác dùng, VoiceDesk tự chuyển sang cổng trống kế tiếp (thử 20 cổng) và lưu lại ở đây |

## 8. Gỡ lỗi

| Hiện tượng | Cách xử lý |
|---|---|
| Điện thoại báo "Đang tìm máy tính" mãi | Kiểm tra máy tính đang bật và cửa sổ Start.cmd còn mở; Tailscale đang bật ở cả hai máy |
| Start.cmd ghi "Từ điện thoại: chưa có" | Tailscale chưa cài hoặc chưa đăng nhập trên máy tính. Nếu máy vừa bật, Tailscale cần vài giây: VoiceDesk tự thử lại và in dòng "Tailscale đã sẵn sàng" |
| Sau khi khởi động lại máy tính, điện thoại không thấy máy | Windows đã đăng nhập chưa; cửa sổ VoiceDesk có trên thanh tác vụ không (nếu không: chạy `Autostart.cmd status`); Tailscale trên máy tính còn đăng nhập không |
| Điện thoại báo "Máy tính tạm khóa cửa" | Có ai đó nhập sai mã 5 lần. Không cần làm gì: điện thoại đã ghép tự vào lại khi hết thời gian khóa |
| Điện thoại báo "Mã ghép nối không đúng" | Mã trên máy tính đã bị đổi (`--new-token`). Chạy `Start.cmd --pair` và quét mã QR mới |
| Điện thoại báo "Claude không nhận khóa API đang lưu" | Chạy `ApiKey.cmd` trên máy tính để nhập lại khóa |
| Tailscale báo cần bật HTTPS | Lệnh in ra một đường link: mở link, bật HTTPS cho mạng của bạn, rồi chạy lại Start.cmd |
| Tailscale Serve báo thiếu quyền | Mở Command Prompt bằng "Run as administrator", chạy `tailscale serve --bg 8765` một lần (thay 8765 bằng cổng VoiceDesk in ra lúc khởi động, nếu đã chuyển cổng) |
| Bấm micro không có gì xảy ra | Mở bằng Chrome (không phải Samsung Internet), đã cho phép micro, và địa chỉ bắt đầu bằng `https://` |
| Điện thoại báo "Máy tính đang khóa màn hình…" và hình đứng yên | Windows đang ở màn hình khóa hoặc màn hình đăng nhập. VoiceDesk không nhìn thấy và không gõ được vào đó. **Mở khóa trực tiếp tại máy tính** (PIN, mật khẩu hoặc vân tay). Mở xong, điện thoại tự báo "Máy tính đã mở khóa" và dùng lại bình thường, không cần ghép nối lại |
| Hình đen hoặc đứng yên (không có báo khóa) | Máy tính đang ngủ hoặc tắt màn hình. Đánh thức máy bằng chuột hoặc phím tại máy |
| Nhấp không ăn vào một cửa sổ | Cửa sổ đó chạy quyền quản trị (UAC). VoiceDesk không điều khiển được loại này |
| Chữ có dấu bị sai | Đặt `"typing": "paste"` trong config.json |
| `Setup.cmd` báo "Python tren may qua cu" | Cài Python 3.13 (`winget install Python.Python.3.13`), đóng cửa sổ, bấm đúp lại `Setup.cmd`. Nó tự tìm bản mới bằng lệnh `py` và trong PATH, không dừng ở bản cũ đứng trước. Nếu vẫn báo cũ: đăng xuất Windows, đăng nhập lại |
| Báo "VoiceDesk đang chạy sẵn trên cổng …" | Đã có một VoiceDesk khác chạy (cửa sổ thu nhỏ, hoặc đã tự chạy cùng Windows). Dùng bản đó, hoặc đóng nó rồi chạy lại; hiện lại mã QR bằng `Start.cmd --pair` |
| Báo "Cổng … đang có chương trình khác dùng. VoiceDesk chuyển sang cổng …" | Không cần làm gì. Cổng mới được lưu, lần sau dùng luôn |
| Báo "Không mở được cổng nào từ … đến …" | 20 cổng liên tiếp đều bận. Ghi một cổng khác vào mục `port` trong `config.json` |

## 9. Giới hạn cần biết

- **Màn hình khóa:** VoiceDesk là chương trình thường, không phải dịch vụ hệ thống, nên không nhìn thấy và không gõ được vào màn hình khóa, màn hình đăng nhập hay hộp thoại UAC. Khi gặp tình huống đó, VoiceDesk nhận ra và báo thẳng lên điện thoại ("Máy tính đang khóa màn hình…") thay vì để hình cũ và lỗi khó hiểu; phải mở khóa trực tiếp tại máy tính. Nếu Windows tự khóa sau vài phút, hãy tắt tự khóa và tắt chế độ ngủ khi cần điều khiển từ xa (Windows: Settings, Accounts, Sign-in options, mục hỏi khi nào phải đăng nhập lại sau khi vắng mặt; tên mục có thể khác giữa các bản Windows). Lệnh "khóa máy" nay hỏi xác nhận trước, vì sau khi khóa không mở lại từ xa được.
- **Phải bật máy và đăng nhập Windows trước:** VoiceDesk tự chạy sau khi đăng nhập (nếu đã bật tự khởi động), nhưng không tự bật máy và không qua được màn hình đăng nhập. Chưa có tính năng đánh thức máy từ xa. Windows có thể đặt tự đăng nhập khi bật máy (`netplwiz`); cách đó bỏ lớp mật khẩu lúc mở máy, nên chỉ dùng khi máy đặt ở nơi không ai khác chạm tới được.
- **Chưa có:** truyền âm thanh, chuyển tệp, đồng bộ clipboard, xem nhiều màn hình cùng lúc.
- **AI có thể nhấp nhầm.** Hãy nhìn màn hình khi AI làm việc và dùng nút Dừng khi cần.

## Đã kiểm chứng đến đâu

| Phần | Trạng thái |
|---|---|
| Ghép nối, truyền hình, chạm, gõ tiếng Việt, lệnh nói chạy ngay, hộp xác nhận, nút Dừng, ba bố cục màn hình | Đã chạy tự động: trình duyệt giả lập điện thoại cảm ứng điều khiển một màn hình máy tính thử nghiệm trên Linux (40 bước kiểm tra) |
| Lưu đăng nhập: máy tính tắt rồi bật lại, mở lại app, nhập khóa sau khi đang chạy, bị tạm khóa rồi tự vào lại | Đã chạy tự động trong 40 bước trên: tắt hẳn máy chủ rồi chạy lại, điện thoại tự kết nối bằng ghép nối cũ |
| Bảo mật ghép nối, vòng lặp AI, máy chủ, bộ lệnh nói, nhập khóa, tự khởi động | Đã chạy tự động: hơn 140 bài test trên Linux; Windows chạy qua GitHub Actions |
| Kiểm tra khóa với Claude thật | Đã thử một lần với một khóa giả: Claude từ chối và chương trình báo đúng "không nhận khóa". Chưa thử với khóa thật |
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

Cấu trúc: `voicedesk/server.py` (máy chủ, WebSocket), `screen.py` và `inputs.py` (chụp màn hình, chuột, phím), `intents.py` và `actions.py` (lệnh nói chạy ngay), `agent.py` (vòng lặp Claude computer use), `pairing.py` (Tailscale, mã QR), `apikey.py` (nhập và lưu khóa), `autostart.py` (tự chạy cùng Windows), `web/` (app trên điện thoại). Mục tiêu gốc ở `GOAL.md`, tình trạng bàn giao ở `HANDOFF.md`.
