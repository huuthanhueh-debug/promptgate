# GOAL: VoiceDesk

Yêu cầu gốc được viết lại theo thang điểm PromptGate trước khi triển khai. Bản viết lại dưới đây là đặc tả của dự án.

## Điểm PromptGate

| Tiêu chí | Tối đa | Yêu cầu gốc | Bản viết lại |
|---|---|---|---|
| Mục tiêu | 25 | 25 | 25 |
| Ngữ cảnh | 15 | 15 | 15 |
| Đầu ra | 15 | 15 | 15 |
| Ràng buộc | 15 | 0 | 15 |
| Tiêu chí hoàn thành | 10 | 0 | 10 |
| Gọn | 10 | 10 | 10 |
| Độ sâu | 10 | 3 | 10 |
| **Tổng** | **100** | **68** | **100** |

Chấm bằng `node scripts/optimize.js --json` của PromptGate 1.4.0. Yêu cầu gốc thiếu ba phần: ràng buộc (an toàn, mạng), tiêu chí hoàn thành, và chỉ dẫn về độ sâu.

## Bản viết lại (100/100)

```
Mục tiêu: Xây app VoiceDesk kiểu TeamViewer/DeskIn: từ Samsung Z Fold 8, tôi xem màn hình PC Windows theo thời gian thực, chạm để nhấp, gõ chữ, và ra lệnh nói tiếng Việt để máy tự làm: mở Outlook, mở thư mục đang thấy, thao tác Chrome, ChatGPT, Claude, soạn rồi gửi thư.

Ngữ cảnh: PC chạy Windows 11, có Unikey, chỉ bật trong giờ làm việc; phone ở ngoài mạng nội bộ. Mã nguồn đặt tại `voicedesk/` trên nhánh `ccr-fcc1636b-d3ncps`. Phần AI gọi Claude API (`computer_toolset_20260801`), khóa đọc từ `ANTHROPIC_API_KEY`.

Đầu ra:
1. Host Python cho PC: truyền ảnh màn qua WebSocket, nhận chuột và bàn phím, bộ lệnh tức thì không tốn phí, tác tử AI cho việc nhiều bước.
2. PWA cài lên Fold: bố cục riêng cho màn ngoài và màn gập mở, nút micro, bàn phím ảo, nhật ký hội thoại.
3. `voicedesk/README.md` hướng dẫn cài từng bước kèm bảng câu lệnh mẫu; GOAL.md, HANDOFF.md.

Ràng buộc:
- Kết nối chỉ đi qua Tailscale (HTTPS), không mở cổng ra Internet; bắt buộc ghép nối bằng mã bí mật 256 bit.
- Hành động khó hoàn tác (gửi thư, xóa, thanh toán, đăng bài) phải dừng chờ tôi bấm Đồng ý; luôn có nút Dừng.
- Không chạy ẩn, không lưu ảnh chụp ra đĩa, ghi nhật ký mọi thao tác.
- Tối đa 40 bước cho mỗi yêu cầu AI.

Hoàn thành khi:
- Test pass trên Linux (Xvfb) lẫn Windows (GitHub Actions).
- Demo đầu-cuối bằng trình duyệt giả lập Fold: thấy khung hình, chạm ra cú nhấp đúng tọa độ, câu nói mẫu chạy được; có ảnh chụp màn hình làm bằng chứng.
- Báo cáo lại rõ phần nào đã kiểm chứng, phần nào còn chờ thử trên máy thật.

Ultrathink. Lập kế hoạch ngắn trước khi làm, tự kiểm tra kết quả trước khi báo xong, không dừng giữa chừng.
```

## Lựa chọn kỹ thuật do Claude quyết định

Yêu cầu gốc không nêu cách làm, nên các điểm sau là quyết định của người xây, có thể đổi:

| Điểm | Lựa chọn | Lý do |
|---|---|---|
| App trên điện thoại | PWA (web app cài từ Chrome), không phải APK | Không cần ký và cài APK; cập nhật bằng cách sửa file trên máy tính |
| Máy chủ trên máy tính | Python (aiohttp, mss, pynput) | Cài bằng một lệnh, đọc và sửa được |
| Kết nối từ xa | Tailscale Serve (HTTPS trong mạng riêng) | Không mở cổng ra Internet; HTTPS là điều kiện để Chrome cho dùng micro |
| Nhận giọng nói | Web Speech API của Chrome trên điện thoại | Có sẵn, hỗ trợ tiếng Việt, không tốn phí |
| AI thao tác màn hình | Claude API, bộ công cụ `computer_toolset_20260801`, model mặc định `claude-opus-5-5` | Vòng lặp chạy ngay trên máy tính, ảnh màn hình không qua máy chủ trung gian nào khác |
| Tên app | VoiceDesk | Tên tạm, đổi được |
