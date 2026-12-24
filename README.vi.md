# PromptGate

[![tests](https://github.com/huuthanhueh-debug/promptgate/actions/workflows/test.yml/badge.svg)](https://github.com/huuthanhueh-debug/promptgate/actions/workflows/test.yml) [![license: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE) [![node >=18](https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg)](package.json) [![release](https://img.shields.io/github/v/release/huuthanhueh-debug/promptgate?filter=v*)](https://github.com/huuthanhueh-debug/promptgate/releases)

**Cánh cổng giữa bàn phím và Claude.** Nó đọc prompt trước Claude: chấm điểm, đưa bản viết tốt hơn, gợi ý model nào là đủ, và chọn skill phù hợp. Chạy bằng quy tắc ngay trên máy, không thư viện ngoài, tiếng Việt và tiếng Anh. Miễn phí, giấy phép MIT.

[English](README.md) · [Model router](docs/model-router.md) · [Skill router](docs/skill-router.md) · [Đặc tả](docs/SPEC.md) · [Cài cho văn phòng](docs/TEAM-INSTALL.vi.md)

## Cài đặt

```bash
claude plugin marketplace add huuthanhueh-debug/promptgate
claude plugin install promptgate@promptgate
```

Khởi động lại Claude Code rồi gõ prompt như bình thường. Cần Node.js 18+. Chạy trên CLI, tab Code của app Claude desktop và VS Code, trên Windows, macOS, Linux.

## Có gì

| Tính năng | Làm gì | Dùng ở đâu |
|---|---|---|
| **Chấm điểm prompt** | 0–100 theo mục tiêu, ngữ cảnh, đầu ra, ràng buộc, tiêu chí xong | plugin, tray, claude.ai |
| **Bản viết lại A / B / C** | prompt yếu được trả lại thành ba bản đã điền sẵn, bấm chọn | plugin, tray, claude.ai |
| **Sửa chính tả (Việt/Anh)** | lỗi gõ, viết tắt, đặt sai dấu, Telex chưa chuyển; không đụng code, URL, đường dẫn | plugin, tray, claude.ai |
| **Gợi ý model** | mỗi prompt một dòng: model và effort nào là đủ, đổi giữa phiên có lời không | plugin, tray, claude.ai |
| **Chọn skill** | chọn skill/plugin đã cài hợp với prompt, để Claude nạp đúng thay vì đoán theo tên | hook, tray |
| **Việc nhiều phiên** | việc dài được thêm khối bàn giao; đầu phiên tự đọc `GOAL.md` / `HANDOFF.md` | plugin |
| **Báo cáo lịch sử** | quét lịch sử trên máy: prompt yếu, thói quen, xu hướng tuần, dashboard HTML | plugin |
| **Kiểm tra cài đặt** | xem mọi phiên bản trên máy đã chạy chưa | plugin |
| **Gói ngành** | `general`, `coding`, `writing`, `business`, `hospitality`, thêm gói của bạn | tất cả |

## Cổng chấm prompt

```
PromptGate ▸ 32/100 · sửa lỗi · chiều sâu chuẩn
Thiếu: mục tiêu, ngữ cảnh, ràng buộc, tiêu chí hoàn thành · Thừa: 1 câu xã giao
Mẹo: Bắt đầu bằng một động từ + đối tượng cụ thể thay vì "cái này / nó".
```

**Đề xuất (mặc định).** Không chặn gì. Claude viết ba bản, tự điền chỗ thiếu từ hội thoại và hiện thành nút bấm:

```
A · Gọn     — ý chính + 1 dòng đầu ra
B · Chuẩn   — mục tiêu, ngữ cảnh, đầu ra, ràng buộc, hoàn thành khi
C · Sâu     — như B + kế hoạch ngắn, ca biên, tự kiểm tra, làm trọn   (Khuyên dùng)
Gửi nguyên bản
```

**Chặn.** `/promptgate:config block` dừng prompt yếu và đưa bản viết lại có chỗ trống ⟨…⟩ để bạn điền.

| Chế độ | Yếu dưới | Hiện điểm dưới |
|---|---|---|
| `strict` | 70 | luôn |
| `balanced` (mặc định) | 50 | 75 |
| `gentle` | 30 | không |
| `off` | – | – |

Thêm `//` ở đầu prompt để bỏ qua một lần. Câu ngắn kiểu "ok", lệnh `/…` và sự kiện tự động không bị đụng. Theo từng dự án: tạo `.promptgate.json` ở gốc repo với `mode`, `blockBelow`, `showBelow`, `minWords`, `language`.

## Gợi ý model

Mỗi prompt có một dòng như `Sonnet · effort medium · /model sonnet`. Nó tính cả chi phí nạp lại ngữ cảnh, nên khi đổi model tốn hơn phần tiết kiệm thì nó bảo giữ nguyên. Nó chỉ gợi ý, bạn tự gõ lệnh. Tắt bằng `/promptgate:router off`. Trọng số độ khó là ước lượng, chưa đo theo kết quả: xem [docs/model-router.md](docs/model-router.md).

## Chọn skill

Khi cài nhiều plugin, Claude Code chỉ đưa cho Claude tên của phần lớn skill. Bộ chọn skill giữ mô tả trong một chỉ mục trên máy và chỉ ra một đến ba skill hợp nhất. Đây là hook riêng, bạn tự bật, chạy từ bản clone của kho:

```bash
git clone https://github.com/huuthanhueh-debug/promptgate
cd promptgate
node scripts/pg-cli.js skills install     # ghi ~/.claude/settings.json, có sao lưu
```

`node scripts/pg-cli.js skills "<prompt>"` cho biết vì sao chọn, `skills uninstall` gỡ hook. Sở thích và skill riêng của bạn đặt trong `~/.claude/promptgate/skill-intents.json`. Nó chạy theo quy tắc nên câu diễn đạt lạ có thể không được gợi ý hoặc gợi ý sai: [docs/skill-router.md](docs/skill-router.md).

## Các phiên bản khác

- **Tray Windows**: bôi đen chữ trong bất kỳ app nào, nhấn **Ctrl+Alt+P**, chọn A/B/C. Clone kho rồi chạy `tray\PromptGate.cmd`. Xem [tray/README.vi.md](tray/README.vi.md).
- **claude.ai**: [Chrome Web Store](https://chromewebstore.google.com/detail/ohfifdheanlidimoffbkbkednifkpiae) (có thể cũ hơn kho này), hoặc tự nạp [`extension/`](extension/README.vi.md).
- **PromptGate Video (bản thử)**: app dựng video offline, có prompt cho 11 công cụ AI video, chạy trên máy tính và Android (APK). Xem [video/README.vi.md](video/README.vi.md); chạy `npm start`.
- **App của bạn**: engine là một module Node, xem [docs/INTEGRATION.md](docs/INTEGRATION.md).

## Lệnh

| Lệnh | Việc |
|---|---|
| `/promptgate:status` | chế độ, gói, thống kê 7 ngày |
| `/promptgate:optimize <text>` | chấm và viết lại theo yêu cầu |
| `/promptgate:history [ngày\|--all]` | báo cáo từ lịch sử trên máy |
| `/promptgate:config <strict\|balanced\|gentle\|off>` | độ khó tính |
| `/promptgate:route <prompt>` | model và effort nào là đủ |
| `/promptgate:router <on\|off\|saver\|balanced\|quality\|status>` | cấu hình gợi ý model |
| `/promptgate:doctor [--fix]` | kiểm tra cài đặt |
| `/promptgate:brain <rules\|llm>` | viết lại bằng quy tắc, hoặc bằng `claude -p` của bạn |

## Riêng tư

Mọi thứ chạy trên máy bạn. Không telemetry, không tài khoản, không dùng mạng. Log chỉ lưu điểm và loại việc, không lưu nội dung prompt. Ngoại lệ duy nhất đang tắt sẵn: `brain llm` gửi prompt bạn vừa gõ qua đăng nhập Claude hoặc API key của chính bạn. Xem [SECURITY.md](SECURITY.md).

## Đóng góp

Hoan nghênh issue và pull request, nhất là gói ngành mới và nhóm skill mới.

```bash
npm test
node scripts/optimize.js "prompt của bạn"
```

MIT © PromptGate contributors
