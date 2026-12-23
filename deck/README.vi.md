# PromptGate Deck

Biến máy tính bảng Android thành bàn điều khiển cảm ứng cho PC Windows qua một sợi cáp USB-C. Màn hình gồm ba phần:

- **Các nút** mở ứng dụng, trang web, thư mục, phím tắt và mẫu prompt.
- **Một dải nút tự đổi** theo ứng dụng đang mở trên PC.
- **Bảng token AI** đọc thẳng từ log trên máy, không qua dịch vụ ngoài.

*English: [README.md](README.md)*

## Có gì

| Phần | Làm gì |
|---|---|
| Trang nút (vuốt ngang) | Công việc, AI, Tài chính, Máy tính; thêm, sửa, đổi chỗ nút ngay trên máy tính bảng |
| Mở hoặc chuyển sang | Nút ứng dụng: nếu cửa sổ đã mở thì đưa lên trước, chưa mở thì mở mới |
| Dải theo ngữ cảnh | Đang ở Excel thì hiện Lưu, Bộ lọc, Tổng nhanh. Đang chat với Claude, ChatGPT hoặc Gemini thì hiện Gửi, Ngắn hơn, Thành bảng. Word, Zoom, Teams, File Explorer cũng có dải riêng |
| Hay dùng giờ này | Khi không có ngữ cảnh, dải hiện các nút bạn hay bấm quanh giờ hiện tại (học từ chính thói quen của bạn) |
| AI một chạm | Bôi đen trên PC, chạm "Tóm tắt", "Dịch", "Viết lại": Deck chép phần bôi đen, mở đúng AI, dán và gửi |
| Mẫu prompt | Ô điền ⟨người nhận⟩, ⟨chủ đề⟩…; PromptGate chấm điểm trực tiếp, nút "Nâng cấp" thay bằng bản tốt hơn |
| Token AI | Hôm nay, 7 ngày, 30 ngày; theo công cụ, model, dự án; phiên 5 giờ của Claude (còn bao lâu, so với đỉnh các phiên trước) |
| Âm lịch | Ngày âm hôm nay, đếm ngược giỗ, Tết, sinh nhật (âm hoặc dương) |
| Thanh dưới | Hiện desktop, đa nhiệm, chuyển desktop ảo, âm lượng, khóa máy |

## Đo được token nào

| Công cụ | Nguồn | Độ chính xác |
|---|---|---|
| Claude Code | `~/.claude/projects/**/*.jsonl` | Chính xác từng lượt trả lời (input, output, ghi cache, đọc cache) |
| Codex CLI | `~/.codex/sessions/**/*.jsonl` | Chính xác theo sự kiện `token_count` |
| Gemini CLI | `~/.gemini/tmp/*/chats/session-*.json` | Chính xác theo từng tin nhắn |
| claude.ai, ChatGPT, Gemini trên web | không có | **Không đo được.** Các trang này không công bố số token cho người dùng |

"Giá trị quy theo giá API" là số tiền nếu lượng token đó được gọi qua API, theo bảng giá công bố. Gói thuê bao (Claude Pro/Max, ChatGPT Plus) không trả số này. Model chưa có giá trong bảng (Codex, Gemini) vẫn được đếm token nhưng không cộng tiền; thêm giá ở `usage.pricing` trong cấu hình nếu cần.

"Phiên 5 giờ" bắt đầu từ tin nhắn Claude đầu tiên, làm tròn xuống đầu giờ, giống cách hạn mức gói thuê bao reset. Phần trăm là so với phiên lớn nhất trước đó, **không phải** hạn mức thật (Anthropic không công bố con số này).

## Cài đặt (một lần)

**Trên PC Windows**

1. Cài [Node.js LTS](https://nodejs.org) nếu chưa có.
2. Mở thư mục `deck\win`, chạy **`Cai-dat.cmd`**. Bộ cài:
   - kiểm tra Node.js;
   - tải Android platform-tools (adb, khoảng 7 MB) vào `deck\tools`;
   - tạo lối tắt chạy ngầm khi mở Windows và biểu tượng **PromptGate Deck** trên Desktop;
   - khởi động Deck.

**Trên máy tính bảng Android**

1. Cài đặt → Thông tin máy → Thông tin phần mềm: chạm 7 lần vào "Số hiệu bản tạo" để bật Tùy chọn nhà phát triển.
2. Cài đặt → Tùy chọn nhà phát triển: bật **Gỡ lỗi USB**.
3. Cắm cáp USB-C vào PC, bấm **Cho phép** và tick "Luôn cho phép máy tính này".
4. Trang điều khiển tự mở trong Chrome. Menu ⋮ → **Thêm vào màn hình chính** để mở toàn màn hình như một ứng dụng.

Từ lần sau chỉ cần cắm cáp: Deck tự nối, tự mở trang và giữ màn hình sáng khi đang sạc.

Máy Samsung cần [Samsung USB Driver](https://developer.samsung.com/android-usb-driver) nếu PC không nhận thiết bị.

### Máy tính bảng Samsung đời phổ thông (ví dụ Galaxy Tab A7 Lite, 8,7 inch)

| Việc | Cách làm |
|---|---|
| Trình duyệt | Dùng Chrome, không dùng Samsung Internet. Đặt `"browserPackage": "com.android.chrome"` trong cấu hình để Deck luôn mở bằng Chrome |
| Toàn màn hình | Chrome → ⋮ → **Thêm vào màn hình chính**, rồi mở từ biểu tượng đó. Thanh địa chỉ chiếm gần 1/8 màn hình nhỏ |
| Xoay ngang | Deck có bố cục gọn riêng cho màn hình dưới 1120 px: 5 cột x 3 hàng nút, tab chỉ hiện biểu tượng (trừ tab đang mở) |
| Pin | Cổng USB 2.0 của PC sạc chậm (khoảng 0,5 A). Giảm độ sáng còn 40 đến 60% để pin không tụt khi dùng cả ngày |
| Hiệu năng | Chế độ nhẹ tự bật trên máy này (xem mục dưới). Nếu vẫn thấy giật: Cài đặt của Deck → **Chế độ nhẹ: Bật** |
| Không tắt màn hình | Deck tự bật "Không khóa màn hình khi sạc" qua adb. Nếu vẫn tắt: Tùy chọn nhà phát triển → **Không khóa màn hình** |

## Ứng dụng Android (tùy chọn)

File `PromptGate-Deck.apk` là một khung toàn màn hình mở đúng trang Deck: không có thanh địa chỉ, màn hình luôn sáng, và hiện "Đang chờ PC…" khi chưa cắm cáp. Cài một lần; từ đó PC tự mở ứng dụng này khi cắm cáp. Chưa cài thì Deck vẫn mở bằng Chrome như cũ. Cách cài và cách tự build: `deck/android/README.md`.

## Chế độ nhẹ cho máy tính bảng yếu

Máy tính bảng báo từ 4 GB RAM trở xuống (Galaxy Tab A7 Lite báo 2 hoặc 4) tự chuyển sang chế độ nhẹ:

| Bình thường | Chế độ nhẹ |
|---|---|
| Nút có ánh màu chuyển sắc, nền có quầng sáng | Nút phẳng, nền phẳng, vẫn giữ ô biểu tượng màu |
| Bóng đổ dưới thanh dưới, thông báo, bảng trượt | Không bóng đổ, dùng viền |
| Chấm đỏ nhấp nháy khi mất kết nối, nút rung khi sửa | Chấm đứng yên, nút sửa có viền gạch |
| Bấm tab thì trang trượt sang | Bấm tab thì trang hiện ngay |

Đổi tay: Cài đặt → **Chế độ nhẹ**: Tự động, Bật hoặc Tắt. Lựa chọn lưu riêng trên từng máy, nên mở Deck trên PC vẫn đủ hiệu ứng.

Ở mọi chế độ, Deck còn:
- chỉ vẽ lại phần có dữ liệu đổi, không vẽ lại cả màn hình;
- không vẽ gì khi màn hình tablet tắt, mở lại thì cập nhật một lần;
- đồng hồ chỉ đổi mỗi phút, số CPU và RAM chỉ gửi khi đổi rõ;
- dùng font Be Vietnam Pro lưu ngay trên PC, không tải từ Google: trang mở nhanh hơn và vẫn hiện đúng font khi tablet không có Internet.

Đo trên Chrome với CPU chậm đi 6 lần, màn hình 893 × 533 như A7 Lite:

| Chỉ số | Trước | Chế độ nhẹ |
|---|---|---|
| CPU dùng khi để yên, mỗi phút | 728 ms | khoảng 200 ms |
| Số lần tính lại bố cục khi để yên, mỗi phút | 22 | 2 đến 4 |
| Hiện hình đầu tiên | 456 ms | 124 đến 144 ms |
| Yêu cầu ra trang ngoài | 12 (Google Fonts) | 0 |
| Bấm qua 5 tab rồi về | 1435 ms | khoảng 340 ms |

## Độ nhạy: bấm là hiện

| Khâu | Deck làm gì |
|---|---|
| Máy tính bảng → PC | Kết nối HTTP giữ mở suốt, không phải bắt tay lại mỗi lần bấm. Lệnh bấm đi thẳng qua cáp, không qua service worker |
| App đã mở | Đưa đúng cửa sổ đó lên trước, kể cả khi đang thu nhỏ, không mở thêm bản thứ hai |
| App chưa mở | Mở app, rồi canh tối đa 15 giây: cửa sổ vừa hiện là đưa lên trước ngay, kể cả app khởi động chậm như Excel, Word |
| Trang web | Mở tab mới và đưa cửa sổ trình duyệt chứa tab đó lên trước |
| Màn hình laptop đang tắt vì không dùng | Mỗi lần bấm đánh thức màn hình |
| Windows chặn đổi cửa sổ | Deck thử lần lượt nhiều cách, chỉ dùng phím Alt khi các cách nhẹ hơn không được |
| Rút cáp rồi cắm lại | Nhận ra ngay, nối lại trong khoảng 1 giây, không mở thêm tab trùng |

Kiểm tra: Cài đặt → **Đo độ nhạy**. Cáp tốt cắm thẳng vào laptop thường dưới 15 ms. Trên 40 ms: thử cáp khác, hoặc cắm thẳng vào cổng của laptop thay vì qua hub. Dòng "Lần bấm gần nhất" cho biết tổng thời gian và phần PC xử lý.

Giới hạn của Windows:
- Laptop đang khóa: Deck vẫn mở app, nhưng phải mở khóa mới thấy. Máy tính bảng sẽ báo "PC đang khóa".
- Ứng dụng chạy quyền Administrator: vẫn đưa lên trước được, nhưng không nhận phím hay dán từ Deck.

## Sửa nút

| Cách | Làm thế nào |
|---|---|
| Trên máy tính bảng | Bấm biểu tượng bút ở góc trên, chạm một nút để sửa; hoặc nhấn giữ một nút bất kỳ |
| Trên PC bằng chuột | Bấm biểu tượng PromptGate Deck trên Desktop: trang mở trong trình duyệt, sửa y như trên máy tính bảng |
| Chọn ứng dụng đang mở | Trong khung sửa nút, loại "Mở ứng dụng", bấm "Chọn từ ứng dụng đang mở trên PC" |
| Sửa toàn bộ bằng JSON | Cài đặt → Nâng cao; hoặc mở `%USERPROFILE%\.promptgate-deck\config.json` |
| Hoàn tác | Cài đặt → "Khôi phục bản trước" (mỗi lần lưu đều giữ bản cũ) |

Loại hành động: mở web, mở ứng dụng, mở thư mục, phím tắt (`Ctrl+Shift+S`, `Win+Shift+S`…), dán câu soạn sẵn, gửi cho AI, mẫu prompt, âm thanh, lệnh hệ thống, chuyển trang, chuỗi lệnh.

Biến dùng được trong câu và prompt: `{selection}` (phần đang bôi đen trên PC), `{clipboard}`, `{date}`, `{time}`, `{weekday}`.

## An toàn

- Deck chỉ nghe ở `127.0.0.1`. Máy tính bảng đi vào qua `adb reverse` trên cáp USB, nên không lộ ra mạng văn phòng hay Wi-Fi khách sạn.
- Mọi lệnh cần mã ghép nối trong `%USERPROFILE%\.promptgate-deck\key.txt`. Xóa file này để đổi mã.
- Không có nút nào chạy lệnh shell tùy ý. Địa chỉ `javascript:`, `data:`, `file:` bị từ chối.
- Deck không đặt lệnh mua bán. Trang Tài chính chỉ mở trang để xem.
- Token được đọc từ file log trên máy. Không gửi dữ liệu ra ngoài. Biểu tượng "LOGO" của nút lấy favicon từ Google; muốn tắt thì đổi biểu tượng nút sang hình có sẵn.

## Lệnh

| Lệnh | Việc |
|---|---|
| `npm run deck` | Chạy Deck (có cửa sổ, để xem log) |
| `npm run deck:url` | In đường dẫn kèm mã ghép nối |
| `node deck/server.js --open` | Chạy và mở trên trình duyệt PC |
| `deck\win\Go-cai-dat.cmd` | Gỡ lối tắt, dừng Deck; giữ lại các nút |
| `npm run test:deck` | Chạy bộ kiểm thử (không cần Windows) |

## Gỡ rối

| Hiện tượng | Cách xử lý |
|---|---|
| Máy tính bảng không tự mở trang | Kiểm tra đã bật Gỡ lỗi USB và đã bấm Cho phép. Rút ra cắm lại. Thử cáp khác (cáp chỉ sạc không truyền dữ liệu) |
| "Mất kết nối với PC" | PC đang tắt hoặc Deck chưa chạy: bấm biểu tượng trên Desktop |
| Nút dán chữ nhưng không thấy gì | Cửa sổ đích phải đang mở và ô nhập phải nhận Ctrl+V. Bật "Gửi luôn" chỉ khi Enter là gửi |
| Ứng dụng chạy với quyền Administrator không nhận phím | Windows chặn chương trình thường gửi phím vào cửa sổ Admin |
| Bảng token trống | Công cụ đó chưa ghi log trên PC này, hoặc đã tắt trong Cài đặt → Theo dõi token |
| Xem log | `%USERPROFILE%\.promptgate-deck\deck.log` |
