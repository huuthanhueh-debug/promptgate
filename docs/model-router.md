# Model router: một chuẩn quyết định cho mọi prompt

PromptGate đọc từng prompt và trả về **một quyết định**: đổi xuống model rẻ hơn, đổi lên model mạnh hơn, giữ nguyên, hoặc bỏ qua. Quyết định dựa trên hai thứ:

- độ khó của prompt (điểm 0–100, xem phần "Cách chấm");
- tình trạng phiên đang chạy: model đang dùng, ngữ cảnh dài bao nhiêu token, cache còn sống không.

Phần thứ hai là điểm mới của chuẩn này. Số đo trên lịch sử Claude Code của một máy dùng nhiều cho thấy 81% chi phí nằm ở ngữ cảnh (đọc và ghi cache), chỉ 19% ở output. Vì vậy đổi model giữa một phiên dài có thể tốn hơn là tiết kiệm.

Router chỉ **gợi ý**. Hook không đổi được model, nên dòng gợi ý in sẵn lệnh `/model <tên>` và `/effort <mức>` để bạn gõ.

## Gợi ý hiện ở đâu

| Nơi | Cách hiện |
|---|---|
| Tray (Ctrl+Alt+P) | Dòng xanh, chữ cỡ thường, ngay dưới điểm. Sau khi chọn A/B/C, một thông báo 6 giây ở góc màn hình lặp lại dòng này. Nếu text lấy từ app Claude, tray đọc transcript Claude Code ghi gần nhất (trong vòng 1 giờ) để biết model đang dùng. Đây là chỗ đổi model còn miễn phí, vì prompt chưa gửi. |
| Claude Code trong app Claude desktop | App chỉ ghi thông báo của hook vào transcript (`hook_system_message`), không hiện ra màn hình. Vì vậy Claude được nhờ mở đầu câu trả lời bằng đúng dòng gợi ý. Chỉ áp dụng cho prompt gõ tay; không áp dụng cho task tự động (`promptSource=system`) hay `claude -p`/SDK. |
| Claude Code trong terminal | Dòng thông báo của hook ngay dưới prompt. |
| Extension claude.ai | Dòng trong panel PG (bấm nút PG hoặc Ctrl+Shift+P), không có lệnh `/model`. |

## Các quyết định

| Hành động | Khi nào | Dòng hiển thị (ví dụ) |
|---|---|---|
| bỏ qua | Prompt rỗng, slash command, tin tự động, tiền tố `//`, prompt của subagent, `mode off` | không có dòng |
| giữ (hold) | `ok`, `tiếp tục`, `A`, dưới 3 từ; hoặc prompt mơ hồ/ngắn giữa phiên | `Gợi ý model: giữ Opus: prompt ngắn hoặc nối tiếp, chưa đủ căn cứ để đổi` |
| chọn (pick) | Chưa biết model đang dùng (đầu phiên, tray, extension) | `Gợi ý model: Sonnet · effort medium · vừa (33/100) · /model sonnet · /effort medium` |
| đúng mức (same) | Đang dùng đúng tier | `Gợi ý model: giữ Sonnet, đúng mức · vừa (33/100)` (thêm `/effort` khi cache đã nguội) |
| đổi lên (up) | Cần model mạnh hơn | `… Opus · effort high … · Haiku đang dùng có thể thiếu sức cho việc này` |
| đổi xuống (down) | Rẻ hơn **và** khoản nạp lại ngữ cảnh hoà vốn trong `horizon` lượt (mặc định 3) | `… Sonnet · effort medium … · rẻ hơn Opus đang dùng khoảng 50% · hoà vốn sau ~3 lượt` |
| giữ vì cache (keep) | Model rẻ hơn đủ sức, nhưng nạp lại ngữ cảnh tốn hơn phần tiết kiệm | `Gợi ý model: giữ Opus: Sonnet đủ sức nhưng đổi giữa phiên phải nạp lại ~400k token ngữ cảnh, chỉ có lời sau ~4 lượt · việc tách riêng thì mở phiên mới rồi /model sonnet` |

## Thứ tự quy tắc (`decide()` trong `scripts/lib/router.js`)

1. **Phân loại** (`classify`): bỏ qua, giữ (ack hoặc dưới 3 từ), hoặc việc cần chấm.
2. **Chấm độ khó** (`recommend`): ra tier và effort mong muốn, kèm độ tin cậy.
3. **Model đang dùng**: đọc từ transcript; không có thì dùng `router.current`; vẫn không có thì kết quả là **pick**.
4. Cùng tier thì **same**. Cần mạnh hơn thì **up** (chất lượng trước, kể cả khi độ tin cậy thấp).
5. Rẻ hơn nhưng độ tin cậy **thấp** (prompt mơ hồ hoặc dưới 6 từ) thì **hold**. Ví dụ "sửa lỗi này đi" nằm giữa một phiên khó: chữ trong prompt không cho thấy độ khó của việc đang làm.
6. **Giới hạn bậc** (`maxStepDown`, mặc định 1): giữa phiên chỉ hạ một bậc. Ngoại lệ là độ tin cậy cao, hoặc việc đứng riêng: dịch, email, thư, bài đăng không trỏ tới file nào.
7. **Kinh tế cache**: biết kích thước ngữ cảnh thì tính số lượt hoà vốn. Hoà vốn trong `horizon` lượt thì **down**, ngược lại **keep**. Không biết kích thước thì **down**, không kèm phần tính.

## Mô hình chi phí

Chi phí cho một prompt trên model M, với ngữ cảnh C token:

- **Cache còn sống**: mỗi lượt gọi đọc cache, nên = số lượt gọi × C × giá đọc cache + output × giá output × hệ số effort.
- **Đổi model hoặc cache đã nguội**: lượt gọi đầu phải ghi lại cả C với giá ghi 1 giờ; các lượt sau đọc cache.
- **Hoà vốn** = 1 + ⌈(chi phí lượt đầu trên model mới − chi phí ở lại) ÷ (tiết kiệm mỗi lượt sau)⌉.

Giá (USD mỗi triệu token), đọc trên trang giá của Anthropic ngày 28/11/2026:

| Tier | Input | Ghi cache 1 giờ | Đọc cache | Output | Effort mặc định |
|---|---|---|---|---|---|
| Haiku 5.5 (≤100k token) | 0,10 | 0,20 | 0,01 | 0,50 | medium |
| Haiku 5.5 (>100k token) | 0,50 | 1,00 | 0,05 | 2,50 | medium |
| Sonnet 5.5 | 2 | 4 | 0,10 | 10 | high |
| Opus 5.5 | 4 | 8 | 0,20 | 20 | medium |
| Fable 5.2 (và Mythos 5.2) | 8 | 16 | 0,20 | 40 | high |

- Cả bốn model đều có cửa sổ 1M token, nên đổi model không bị giới hạn bởi độ dài ngữ cảnh.
- Opus và Fable có cùng giá đọc cache. Vì vậy đổi từ Fable xuống Opus giữa phiên chỉ tiết kiệm phần output, và gần như không bao giờ hoà vốn trong 3 lượt.

Hai thông số lấy từ transcript của máy này, vì tài liệu không nói rõ:

- **Claude Code ghi cache 1 giờ.** Phiên chính ghi 200,9 triệu token với TTL 1 giờ và 0 token với TTL 5 phút. 12,8 triệu token TTL 5 phút đều nằm trong file subagent.
- **Đổi model làm mất cache.** Có 71 lần đổi model giữa phiên với ngữ cảnh trên 5k token. 62 lần lượt gọi kế tiếp chỉ đọc dưới 20% ngữ cảnh từ cache, 2 lần giữ được; trung vị ngữ cảnh trước khi đổi là 427.619 token. Tài liệu prompt caching không nói cache gắn với model, nhưng có nói đổi effort có thể làm mất cache của phần messages.

Thông số mặc định là trung vị trên 766 chu kỳ prompt của máy này:

- `callsPerPrompt` = 10 lượt gọi mỗi prompt;
- `outPerPrompt` = 11.186 token output mỗi prompt;
- `horizon` = 3. Sau một prompt, số prompt còn lại trong phiên có p25 = 3 và trung vị = 11, nên trong khoảng 75% trường hợp còn ít nhất 3 lượt để hoà vốn.

**Kiểm tra mô hình chi phí** trên 604 prompt có đủ dữ liệu: chi phí thật ÷ chi phí dự báo có trung vị 1,48 (p25 0,61; p75 3,72).

- Mô hình dự báo thấp hơn thực tế vì bỏ qua phần ghi cache cho token mới sinh ra trong prompt, như kết quả tool hay file vừa đọc.
- Phần bị bỏ qua tỉ lệ với giá ghi của model đang dùng, nên khi đổi xuống, mức tiết kiệm thật còn lớn hơn dự báo. Sai lệch này nghiêng về phía "giữ", tức phía an toàn.
- Độ phân tán lớn vì số lượt gọi mỗi prompt dao động từ 3 đến 27.

## Số đo trên lịch sử của một máy dùng nhiều

Lệnh `npm run route:eval`, dữ liệu 19/05–28/11/2026: 324 transcript, 112 phiên, 836 prompt gõ tay. Bỏ qua 466 tin tự động, 1 command và 2 prompt có tiền tố `//`.

| Chỉ số | Router bản đầu (sáng 28/11, `show=auto`) | Chuẩn mới |
|---|---|---|
| Prompt có gợi ý | 306 / 836 (36,6%) | 836 / 836 (100%) |
| Gợi ý đổi xuống | không tính cache | 144 |
| Giữ vì cache | không có | 158 |
| Giữ vì prompt ngắn hoặc mơ hồ | không có | 247 (84 ack/dưới 3 từ + 163 độ tin cậy thấp) |

Phân bố quyết định: hold 247 · pick 112 · same 111 · up 64 · down 144 · keep 158. Số lượt hoà vốn khi có model rẻ hơn: p25 1, trung vị 4, p75 4.

Hai quy tắc an toàn làm số gợi ý "đổi xuống" giảm dần:

- chưa có quy tắc nào: 387;
- thêm quy tắc "không hạ khi độ tin cậy thấp": 232;
- thêm giới hạn bậc: 139;
- hiệu chỉnh lại `outPerPrompt` thành 11.186: 144.

## Cấu hình

Đặt trong `~/.claude/promptgate/config.json` (hoặc `.promptgate.json` của dự án), khoá `router`:

| Khoá | Mặc định | Ý nghĩa |
|---|---|---|
| `enabled` | `true` | Tắt hẳn router. |
| `show` | `always` | `always`: một dòng cho mọi prompt · `auto`: chỉ khi nên đổi model, mỗi phiên một lần (cách của bản đầu) · `off`. |
| `echo` | `auto` | `auto`: nhờ Claude in dòng gợi ý trong app Claude desktop (chỉ prompt gõ tay) · `always`: ở mọi nơi · `off`. Tốn khoảng 100 token mỗi prompt. |
| `bias` | `saver` | `saver` rẻ nhất mà đủ · `balanced` thận trọng hơn một bậc · `quality` nghiêng về model mạnh. |
| `horizon` | `3` | Đổi xuống phải hoà vốn trong bấy nhiêu lượt. |
| `maxStepDown` | `1` | Giữa phiên hạ tối đa bấy nhiêu bậc (`0` = không giới hạn). |
| `callsPerPrompt`, `outPerPrompt` | 10, 11186 | Thói quen của bạn; `npm run route:eval` in số của máy bạn. |
| `tiers`, `minTier`, `maxTier`, `pin`, `maxEffort`, `current`, `prices`, `effortCost` | như bản trước | Giới hạn tier, ghim, trần effort, model đang dùng khi không có transcript, ghi đè giá (`in`, `out`, `hit`, `write`). |

`mode off` tắt cả router. Log ghi thêm `ra` (hành động) bên cạnh `rt`, `re`, `rd`; không bao giờ ghi nội dung prompt.

## Chạy thử

```bash
npm run route:eval                       # báo cáo trên lịch sử Claude Code của máy này (chỉ số tổng hợp)
node scripts/route-eval.js --json        # cùng số liệu, dạng JSON
node scripts/pg-cli.js route "<prompt>"  # gợi ý cho một prompt (model đang dùng = router.current)
node scripts/pg-cli.js router status     # cấu hình đang dùng
npm run test:router                      # test của phần này
npm test                                 # toàn bộ test
```

Trong Claude Code: `/promptgate:route <prompt>`, `/promptgate:router <on|off|saver|balanced|quality|status>`.

## Cách chấm độ khó

Không đổi so với bản đầu: điểm cộng dồn theo loại việc, số file, dòng lỗi, từ khoá code, độ dài, từ khoá việc khó/dễ, số bước, cue chiều sâu/nhanh, handoff, lượt nối tiếp. Bậc thang (cộng độ lệch `bias`: saver 0, balanced +8, quality +16):

| Điểm | ≥90 | ≥75 | ≥60 | ≥45 | ≥30 | ≥15 | <15 |
|---|---|---|---|---|---|---|---|
| Model · effort | Fable · high | Opus · high | Opus · medium | Sonnet · high | Sonnet · medium | Haiku · medium | Haiku · low |

## Giả định và giới hạn

- Giá đọc ngày 28/11/2026; Anthropic đổi giá thì kết quả lệch. Hệ số effort (0,23 / 0,57 / 1 / 1,25 / 1,5) là ước lượng của bên thứ ba, Anthropic không công bố.
- Chi phí quy về giá API. Với gói thuê bao Pro/Max, thứ bị giới hạn là lượt dùng. Giả định ở đây là lượt dùng tỉ lệ với giá API; chưa kiểm chứng.
- Số token output của model mới được coi bằng mức trung bình của phiên, chỉ điều chỉnh theo effort.
- Không tính chi phí quay lại model cũ. Cache 1 giờ của model cũ vẫn còn nếu quay lại trong vòng 1 giờ.
- Trọng số độ khó do Claude chọn. Router chọn tier giống model bạn thực sự dùng ở 129/733 prompt (18%), rẻ hơn ở 478 (65%), mạnh hơn ở 126 (17%). Chưa có nhãn kết quả nên chưa biết bên nào đúng.
- Đã chạy hook bằng stdin trong test và trên một transcript thật dài 152,6 MB: đọc phiên mất 1 ms, hook ~530 ms cả khi có và không có transcript. Chưa thử trong một phiên Claude Code đang mở, chưa thử popup tray và extension trong Chrome thật.

## Câu hỏi lập luận để phát triển tiếp

1. **Độ khó đo bằng chữ hay bằng kết quả?** Chênh lệch 65% "router rẻ hơn model bạn dùng" là tín hiệu cần nhãn. Đề xuất: một nút "thiếu sức / thừa sức" ở tray và extension, ghi vào log, rồi `route:eval` dời ngưỡng bậc thang theo nhãn.
2. **`horizon` = 3 có hợp với bạn không?** Số prompt còn lại trong phiên có trung vị 11. Nếu bạn hay làm nhiều việc dễ liền nhau, `horizon` 5 sẽ cho thêm gợi ý đổi xuống; nếu hay quay lại việc khó ngay, giữ 3.
3. **Nên mở phiên mới thay vì đổi model?** Với ngữ cảnh trung vị 502k token, một câu hỏi không liên quan rẻ nhất khi chạy ở phiên mới. Có nên làm một lệnh mở phiên phụ với Haiku?
4. **Đổi effort giữa phiên cũng có thể làm mất cache** (theo tài liệu prompt caching). Router hiện chỉ gợi ý `/effort` khi cache đã nguội. Cần đo trên transcript xem Claude Code có dùng effort theo từng message (không mất cache) hay không.
5. **Bỏ phần ghi cache cho token mới** làm dự báo thấp hơn thực tế (trung vị ×1,48). Thêm số hạng này sẽ cho kết quả chính xác hơn và nhiều gợi ý đổi xuống hơn. Có muốn nghiêng về phía đó không?
6. **Gói thuê bao.** Nếu biết hệ số lượt dùng thật của từng model trong gói của bạn, thay `prices` bằng hệ số đó để router tối ưu đúng thứ bạn bị giới hạn.
7. **Giá và model mới.** `DATA` ghi ngày đọc giá. Cần cơ chế nhắc khi dữ liệu quá 60–90 ngày.
8. **Có nên tự động đổi model?** Hook không làm được. Có thể chạy việc tách riêng bằng `claude -p --model <tier>`, đổi lại là mất ngữ cảnh phiên. Hiện vẫn để ở mức gợi ý.

Nguồn: trang giá (https://platform.claude.com/docs/en/about-claude/pricing), tài liệu prompt caching (https://platform.claude.com/docs/en/build-with-claude/prompt-caching), trang tổng quan từng model (https://platform.claude.com/docs/en/models/overview), đọc ngày 28/11/2026; transcript Claude Code trên máy này qua `npm run route:eval`.
