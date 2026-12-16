# Harness² pilot: KPI đêm khách sạn

Chạy [Harness²](https://github.com/google-research/harness2) (Google Cloud AI Research, Apache-2.0) trên một việc thật của khách sạn: tính Occupancy, ADR, RevPAR từ danh sách phòng của night audit. Chạy offline, không cần khóa API, không đụng code PromptGate.

## Chạy

Cần Python 3.12 hoặc 3.13 trên Linux, macOS hoặc WSL2 (Harness² chỉ hỗ trợ POSIX).

```bash
git clone --depth 1 https://github.com/google-research/harness2 ../harness2
python3 -m venv .venv-h2 && . .venv-h2/bin/activate
pip install -e ../harness2

python labs/harness2-hotel/run_pilot.py                    # k=1, cả hai chế độ
python labs/harness2-hotel/run_pilot.py --k 2 --mode parallel
python -m unittest discover -s labs/harness2-hotel -v      # 33 test, bỏ qua nếu thiếu harness2
```

Kết quả nằm ở `labs/harness2-hotel/runs/pilot/` (đã `.gitignore`): `report.json`, thư viện bài học `library/`, mọi lần thực thi `executions/`.

## Kết quả mẫu (k=1)

```
task      base   agg          seq
night-1   0/5    5/5 (agg1)   5/5 (c1)
night-2   0/5    5/5 (agg1)   5/5 (c1)
night-3   0/5    5/5 (agg1)   5/5 (c1)
night-4   0/5    5/5 (agg1)   5/5 (c1)
```

Mỗi ô là số dòng KPI đúng trên 5 dòng, chấm bằng đáp án chuẩn nằm ngoài mọi ngữ cảnh mà editor nhìn thấy (`answers/`). Script nền sai thật: crash khi gặp ô giá trống của phòng OOO, đếm phòng OOO và COMP là đã bán.

Điều quan sát được từ chính các lần thực thi (không do kịch bản): ở đêm thường, riêng bản sửa luật khách sạn đã đủ; ở đêm biên (không còn phòng khả dụng, không bán phòng nào), cả bản sửa "tổng quát" lẫn bản sửa "luật khách sạn" đều sai hoặc crash khi đứng riêng, chỉ bản ghép mới đúng. Test `test_neither_edit_alone_survives_the_edge_nights` khóa hành vi này.

## Chứng minh được gì, và không

| Chứng minh | Không chứng minh |
|---|---|
| Đường ống Harness² chạy trọn trên việc nghiệp vụ khách sạn; chạy lại vào cùng thư mục cho kết quả ổn định | Model thật sửa harness giỏi đến đâu |
| Đo trước/sau tách biệt khỏi phương pháp, crash tính là 0 điểm chứ không phải lỗi chấm | Chất lượng bộ chọn: ở đây là kịch bản tính lại từ dữ liệu nguồn |
| Thư viện bài học được ghi đủ cue, lesson, evidence, confidence cho từng đêm | Hiệu quả khi tác vụ không có đáp án chuẩn |

Ở `k=1` Harness² chỉ có một bản cuối nên bỏ qua bước chọn; từ `k=2` bộ chọn mới chạy.

## Quy tắc tính KPI (giả định của bài toán, sửa được)

Phòng khả dụng trừ phòng OOO. Chỉ phòng `SOLD` là đã bán và có doanh thu; `VACANT` và `COMP` không tính. Ô giá trống tính là 0. Làm tròn half-up. Mẫu số bằng 0 thì in `n/a`. Đây là quy tắc của đề bài, không phải khẳng định về chuẩn ngành (USALI, STR); đổi trong `TASK_PROMPT` và `reference_report` của `hotel_pilot.py` nếu khách sạn dùng quy ước khác.

Thêm đêm mới: thêm vào `NIGHTS`; đáp án chuẩn tự sinh từ `reference_report`. Chỉ dùng dữ liệu giả, không đưa dữ liệu thật của khách sạn vào.

## Chuyển sang editor model thật (chưa kiểm chứng)

```bash
harness2-setup jb                                   # nặng: kéo OpenCode, bun, repo và dữ liệu JobBench
export HARNESS2_IMPROVER_MODEL=anthropic/<model>    # định dạng provider/model của OpenCode
export ANTHROPIC_API_KEY=...
python labs/harness2-hotel/run_pilot.py --proposer model --k 1
```

Đoạn này chưa chạy được trong môi trường phát triển (không có khóa API, không có OpenCode). Phần đã kiểm chứng: thiếu `HARNESS2_IMPROVER_MODEL` thì thoát mã 2 kèm thông báo rõ. Kênh `claude_cli` của Harness² ép dùng Claude qua Vertex AI, không dùng đăng nhập Claude thường. Mỗi bước tốn nhiều lần gọi model: đặt ngân sách trần trước, bắt đầu với `--k 1`.
