# Bài học rút ra (VoiceDesk)

Ghi lại những điều đã gặp thật khi xây và kiểm tra, để phiên sau không lặp lại.

## Kỹ thuật

1. **Hộp xác nhận không được che nút micro.** Bản đầu, hộp "Cần xác nhận" phủ lên nút micro nên không thể nói "đồng ý". Bài kiểm tra đầu-cuối phát hiện ra. Đã thêm nút micro ngay trong hộp.
2. **Bỏ dấu tiếng Việt làm hai từ trái nghĩa trùng nhau.** "đúng" và "dừng" bỏ dấu đều thành "dung". Câu trả lời xác nhận phải so khớp có dấu; chữ gõ không dấu mà mơ hồ thì coi là "không".
3. **Tên do người dùng đặt phải được ưu tiên trước mẫu câu chung.** Ứng dụng tên "Phần mềm lễ tân" bị mẫu "mở phần mềm ..." cắt mất hai chữ đầu. Kiểm tra tên riêng trước.
4. **Đọc vị trí con trỏ chuột trên luồng chụp hình, không phải luồng thao tác.** Nếu dùng chung, một thao tác dài của AI làm hình trên điện thoại đứng yên.
5. **Tệp .cmd phải giữ xuống dòng kiểu Windows (CRLF)** và chỉ dùng chữ không dấu. Đánh dấu `*.cmd -text` trong `.gitattributes` để Git không đổi.
6. **Bản SDK `anthropic` 2.x dùng thư viện `httpx2`, không phải `httpx`.** Test không nên dựng lỗi API bằng lớp của thư viện HTTP; dùng đối tượng giả đơn giản.

## Kiểm thử

7. **Chromium không giao diện có sẵn `window.SpeechRecognition` thật.** Muốn giả lập giọng nói phải thay cả `SpeechRecognition` lẫn `webkitSpeechRecognition`, nếu không app dùng bản thật và lệnh nói không bao giờ đến.
8. **Một cú chạm ngay sau cử chỉ hai ngón bị Chromium nuốt.** Chờ khoảng nửa giây sau khi nhấc ngón rồi mới chạm tiếp.
9. **Cuộn có quán tính làm bài kiểm tra đạt giả.** Chờ vị trí cuộn đứng yên rồi mới so sánh.
10. **Đường dẫn TMPDIR dài làm Chromium không khởi động** ("Socket path too long"). Dùng một đường dẫn ngắn.

## Giới hạn đã biết của cách làm này

11. Chương trình thường (không phải dịch vụ hệ thống) không thao tác được trên màn hình khóa và hộp thoại UAC. Đây là khác biệt lớn nhất so với TeamViewer.
12. **Làm tròn thời gian khóa phải làm tròn lên.** Máy chủ từng gửi `wait` làm tròn gần nhất: điện thoại đã ghép mà kết nối đúng nửa giây cuối của đợt tạm khóa nhận `wait: 0`, hiểu là "mã sai" và ngừng thử lại. Sửa: `math.ceil`, và màn hình "mã sai" bấm Kết nối với ô trống thì thử lại ghép nối đã lưu.
13. **"Đã lưu" chưa đủ, phải thử cả đường quay lại.** Ghép nối và khóa vốn đã nằm trên đĩa, nhưng ba chỗ vẫn làm người dùng tưởng bị đăng xuất: không tự thử lại sau tạm khóa, khóa nhập sau không được nhận khi đang chạy (client Claude giữ khóa cũ), Tailscale chưa kịp lên lúc máy vừa bật thì bỏ luôn. Kiểm tra đầu-cuối nay tắt hẳn máy chủ rồi chạy lại.
14. **`start` với tệp .cmd dùng `cmd /K`,** cửa sổ ở lại sau khi tệp chạy xong. Tệp khởi động dùng `start "VoiceDesk" /min cmd /c ""đường dẫn""` để cửa sổ tự đóng khi máy chủ tắt.
15. **`getpass` trên Windows đọc thẳng bàn phím, không đọc stdin.** Đầu vào dẫn qua ống (CI, script) sẽ treo. Chỉ dùng `getpass` khi stdin là cửa sổ lệnh thật; còn lại đọc một dòng từ stdin.
16. **Máy thật có thể có Python cũ đứng trước trong PATH.** Lần chạy đầu trên một máy Windows thật dừng ngay ở `Setup.cmd` vì lệnh `python` đầu tiên là bản cũ (dưới 3.12), dù bản mới có thể đã được cài. Sửa: thử lần lượt `python`, `py -3.13`, `py -3.12`, `py -3` và từng `python.exe` trong PATH, chọn bản đầu tiên từ 3.12 trở lên. CI nay đặt một `python` giả (cũ) lên đầu PATH để kiểm tra đúng tình huống này.
17. **Cổng mặc định có thể đã có người dùng, và "đã có người dùng" chưa chắc là chính mình.** Trên máy thật, cổng 8765 đang do một ứng dụng khác của người dùng giữ, trong khi thông báo cũ khẳng định "VoiceDesk đang chạy sẵn". Làm theo thông báo (tắt chương trình giữ cổng) sẽ tắt nhầm ứng dụng đó. Nay VoiceDesk hỏi cổng bận xem có phải VoiceDesk không (qua `manifest.webmanifest`): đúng thì dừng và báo; không phải thì chuyển sang cổng trống kế tiếp và lưu lại. Không bao giờ chạy hai máy chủ VoiceDesk cùng lúc vì chúng tranh nhau một địa chỉ Tailscale.
18. **Màn hình khóa trông như hỏng, nên phải nói thẳng nguyên nhân.** Trên máy thật, sau khi khóa máy, điện thoại hiện hình cũ của màn hình khóa cùng lỗi `SendInput was blocked` và `ScreenShotError`, còn máy tính ở màn hình đăng nhập. Người dùng không có cách nào hiểu ra cần mở khóa tại máy. Windows chạy màn hình khóa trên một desktop riêng (Winlogon); chương trình thường không chụp và không gõ vào đó được. Cách nhận ra: `OpenInputDesktop` với quyền `DESKTOP_SWITCHDESKTOP` trả về rỗng và lỗi 5 khi desktop riêng đang hiện. VoiceDesk nay kiểm tra mỗi 2 giây, báo lên điện thoại khi khóa và khi mở, thay lỗi khó hiểu bằng nguyên nhân thật, và hỏi xác nhận trước lệnh "khóa máy" (lệnh này từng khóa ngay không hỏi, trong khi tài liệu nói rõ không mở lại từ xa được). Phép kiểm tra chưa thử được trên máy Windows đang khóa thật; xem HANDOFF mục chưa kiểm chứng số 6.
