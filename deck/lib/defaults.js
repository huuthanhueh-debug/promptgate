'use strict';
// Cấu hình mặc định của PromptGate Deck. Lần chạy đầu, bản này (hoặc deck/my-config.json nếu có)
// được chép sang ~/.promptgate-deck/config.json; từ đó mọi chỉnh sửa trên máy tính bảng lưu vào file đó.
//
// Ô (tile):  { id, label, icon, color, action }
//   icon  : tên icon có sẵn ("mail", "sparkles"...), một emoji, "auto" (favicon của trang web) hoặc "letter:C"
//   color : gold | amber | coral | rose | violet | indigo | blue | cyan | teal | green | lime | slate
// Hành động (action.type):
//   url     { url }                                   mở trang web / mailto: / ms-settings:
//   app     { path, args?, focus?: { process?, title? } }   đã mở thì đưa lên trước, chưa mở thì chạy
//   folder  { path }                                  mở thư mục trong Explorer
//   keys    { keys: "Ctrl+Win+Right" }                gửi tổ hợp phím tới cửa sổ đang dùng trên PC
//   text    { text, enter? }                          dán đoạn chữ (hỗ trợ {clipboard} {selection} {date} {time})
//   ai      { target, text, send? }                   mở/đưa AI lên trước rồi dán prompt
//   prompt  { target, template, send? }               mở khung điền ⟨trường⟩, chấm điểm PromptGate rồi dán
//   media   { key: mute|voldown|volup|playpause|next|prev }
//   system  { cmd: lock|monitoroff|showdesktop|taskview|screenshot|taskmgr|explorer|settings|clipboard }
//   multi   { steps: [action...], delay? }
//   page    { page }                                  chuyển trang trên máy tính bảng

const T = (id, label, icon, color, action) => ({ id, label, icon, color, action });
const keys = (k) => ({ type: 'keys', keys: k });
const url = (u) => ({ type: 'url', url: u });
const sys = (cmd) => ({ type: 'system', cmd });
const media = (key) => ({ type: 'media', key });
// Đang mở thì đưa lên trước, chưa mở thì chạy. Địa chỉ claude:// do chính Claude Desktop đăng ký với Windows,
// nên đúng cho cả bản cài cũ lẫn bản mới (gói MSIX, không còn đường dẫn cố định).
// Danh sách địa chỉ: support.claude.com/en/articles/14729294
const claudeApp = { type: 'app', path: 'claude://claude.ai/new', focus: { process: '^claude$' } };

module.exports = {
  version: 1,
  title: 'Bàn điều khiển',
  owner: '',
  theme: 'night',
  accent: 'gold',
  port: 7790, // 7788 is taken by the PromptGate office widget (TQC)
  keepAwake: true,
  autoOpenOnConnect: true,
  keepOpen: true,
  keepAuthorized: true,
  keepAlive: true,
  wakeTablet: true,
  selfReplug: true,
  installApp: true,
  browserPackage: '',
  lan: false,
  restoreClipboard: true,
  usage: { enabled: true, claude: true, codex: true, gemini: true, keepDays: 35, pricing: {} },

  targets: {
    claude: { label: 'Claude', url: 'https://claude.ai/new', match: { title: 'Claude' }, openWait: 3500 },
    chatgpt: { label: 'ChatGPT', url: 'https://chatgpt.com/', match: { title: 'ChatGPT' }, openWait: 3500 },
    gemini: { label: 'Gemini', url: 'https://gemini.google.com/app', match: { title: 'Gemini' }, openWait: 4000 },
    // Ba nơi này nhận prompt ngay trong địa chỉ: Claude điền sẵn, bạn xem lại rồi bấm Gửi.
    'claude-desktop': { label: 'Claude Desktop', url: 'claude://claude.ai/new', openWait: 6000 },
    'claude-cowork': { label: 'Cowork', url: 'claude://cowork/new', openWait: 6000 },
    'claude-code': { label: 'Claude Code', url: 'claude://code/new', openWait: 6000 },
  },

  pages: [
    {
      id: 'work', name: 'Công việc', icon: 'briefcase',
      tiles: [
        T('home-claude-desktop', 'Claude Desktop', 'letter:C', 'coral', claudeApp),
        T('home-chrome', 'Chrome', 'globe', 'amber', { type: 'app', path: 'chrome.exe', focus: { process: '^chrome$' } }),
        T('home-outlook', 'Outlook', 'mail', 'blue', { type: 'app', path: 'outlook.exe', focus: { process: '^OUTLOOK$' } }),
        T('gmail', 'Gmail', 'mail', 'coral', url('https://mail.google.com/')),
        T('calendar', 'Lịch', 'calendar', 'blue', url('https://calendar.google.com/')),
        T('drive', 'Drive', 'folder', 'amber', url('https://drive.google.com/')),
        T('sheets', 'Sheets', 'table', 'green', url('https://docs.google.com/spreadsheets/')),
        T('excel', 'Excel', 'table', 'green', { type: 'app', path: 'excel.exe', focus: { process: '^EXCEL$' } }),
        T('word', 'Word', 'file', 'blue', { type: 'app', path: 'winword.exe', focus: { process: '^WINWORD$' } }),
        T('zalo', 'Zalo', 'message', 'blue', { type: 'app', path: '%LOCALAPPDATA%\\Programs\\Zalo\\Zalo.exe', focus: { process: '^Zalo$' } }),
        T('telegram', 'Telegram', 'send', 'cyan', { type: 'app', path: '%APPDATA%\\Telegram Desktop\\Telegram.exe', focus: { process: '^Telegram$' } }),
        T('docs', 'Tài liệu', 'folder', 'slate', { type: 'folder', path: '%USERPROFILE%\\Documents' }),
        T('downloads', 'Tải về', 'download', 'slate', { type: 'folder', path: '%USERPROFILE%\\Downloads' }),
        T('snip', 'Chụp vùng', 'camera', 'violet', sys('screenshot')),
        T('calc', 'Máy tính', 'calculator', 'slate', { type: 'app', path: 'calc.exe', focus: { process: 'Calculator|CalculatorApp' } }),
      ],
    },
    {
      id: 'ai', name: 'AI', icon: 'sparkles',
      tiles: [
        T('claude', 'Claude', 'letter:C', 'coral', { type: 'app', path: 'https://claude.ai/new', focus: { title: 'Claude' } }),
        T('claude-desktop', 'Claude Desktop', 'letter:C', 'coral', claudeApp),
        T('chatgpt', 'ChatGPT', 'letter:G', 'teal', { type: 'app', path: 'https://chatgpt.com/', focus: { title: 'ChatGPT' } }),
        T('gemini', 'Gemini', 'sparkles', 'blue', { type: 'app', path: 'https://gemini.google.com/app', focus: { title: 'Gemini' } }),
        T('notebooklm', 'NotebookLM', 'book', 'slate', url('https://notebooklm.google.com/')),
        T('claude-code', 'Claude Code', 'terminal', 'gold', { type: 'app', path: 'cmd.exe', args: '/k claude', focus: { process: 'WindowsTerminal|cmd|powershell|pwsh', title: 'claude' } }),
        T('ai-sum', 'Tóm tắt phần đang chọn', 'list', 'violet', { type: 'ai', target: 'claude', send: true, text: 'Tóm tắt nội dung sau thành 5 ý chính và 1 câu kết luận, tiếng Việt, giữ nguyên số liệu:\n\n{selection}' }),
        T('ai-tr', 'Dịch sang tiếng Anh', 'globe', 'indigo', { type: 'ai', target: 'claude', send: true, text: 'Dịch đoạn sau sang tiếng Anh, giọng chuyên nghiệp, giữ nguyên định dạng và thuật ngữ ngành khách sạn. Chỉ trả về bản dịch:\n\n{selection}' }),
        T('ai-polish', 'Viết lại chuyên nghiệp', 'pen', 'rose', { type: 'ai', target: 'claude', send: true, text: 'Viết lại đoạn sau cho chuyên nghiệp và lịch sự hơn, giữ nguyên ý và ngôn ngữ gốc, ngắn gọn hơn nếu được. Chỉ trả về bản viết lại:\n\n{selection}' }),
        T('pr-email', 'Soạn email', 'mail', 'amber', { type: 'prompt', target: 'claude', send: false, template: 'Soạn email gửi ⟨người nhận⟩ về ⟨chủ đề⟩.\nMục tiêu: ⟨điều cần đạt sau email⟩.\nGiọng văn: chuyên nghiệp, lịch sự, chân thành; không mở đầu sáo rỗng, không kết bằng lời mời chào.\nĐầu ra: tiêu đề + nội dung, dưới 180 từ, tiếng ⟨Việt hoặc Anh⟩.\nXong khi: người đọc biết rõ cần làm gì và hạn chót.' }),
        T('pr-report', 'Phân tích báo cáo', 'chart', 'green', { type: 'prompt', target: 'claude', send: false, template: 'Phân tích báo cáo ⟨tên báo cáo⟩ kỳ ⟨kỳ báo cáo⟩, dữ liệu dán bên dưới.\nĐầu ra: 1) 3 điểm chính, 2) bảng so sánh với kỳ trước, 3) 3 rủi ro, 4) 3 hành động đề xuất kèm người phụ trách.\nRàng buộc: chỉ dùng số liệu được cung cấp, ghi rõ chỗ thiếu dữ liệu.\n\n{clipboard}' }),
        T('pr-review', 'Trả lời review khách', 'star', 'gold', { type: 'prompt', target: 'claude', send: false, template: 'Viết phản hồi cho đánh giá của khách trên ⟨nền tảng⟩, nội dung đánh giá dán bên dưới.\nGiọng: cảm ơn chân thành, nhận trách nhiệm điểm chưa tốt, nêu 1 hành động khắc phục cụ thể, mời khách quay lại.\nĐầu ra: 1 đoạn dưới 120 từ, cùng ngôn ngữ với đánh giá.\n\n{clipboard}' }),
        T('pr-minutes', 'Biên bản họp', 'clipboard', 'cyan', { type: 'prompt', target: 'claude', send: false, template: 'Từ ghi chép cuộc họp ⟨tên cuộc họp⟩ dán bên dưới, lập biên bản gồm: mục tiêu, quyết định, bảng việc cần làm (việc, người phụ trách, hạn), vấn đề còn mở. Tiếng Việt, gọn, không thêm thông tin ngoài ghi chép.\n\n{clipboard}' }),
        T('pr-plan', 'Lập kế hoạch', 'target', 'lime', { type: 'prompt', target: 'claude', send: false, template: 'Lập kế hoạch để ⟨mục tiêu⟩ trong ⟨thời hạn⟩.\nBối cảnh: ⟨nguồn lực, ngân sách, ràng buộc⟩.\nĐầu ra: bảng các bước (việc, người làm, hạn, chỉ số hoàn thành), 3 rủi ro chính kèm cách giảm, việc làm ngay hôm nay.\nXong khi: mỗi bước có người làm và hạn rõ ràng.\nultrathink' }),
        T('pr-fix', 'Code: sửa lỗi', 'bug', 'rose', { type: 'prompt', target: 'current', send: false, template: 'Sửa lỗi trong ⟨file hoặc đường dẫn⟩: ⟨mô tả lỗi⟩.\nThông báo lỗi: ⟨dán lỗi⟩.\nKhông đổi ⟨phần phải giữ nguyên⟩.\nXong khi: tái hiện được lỗi trước khi sửa, sau khi sửa không còn, test liên quan vẫn pass.' }),
      ],
    },
    {
      id: 'claude-apps', name: 'Claude', icon: 'bolt',
      tiles: [
        T('cl-app', 'Claude Desktop', 'letter:C', 'coral', claudeApp),
        T('cl-chat', 'Chat mới', 'message', 'coral', url('claude://claude.ai/new')),
        T('cl-cowork', 'Cowork: việc mới', 'briefcase', 'amber', url('claude://cowork/new')),
        T('cl-code', 'Code: phiên mới', 'terminal', 'gold', url('claude://code/new')),
        T('cl-duet', 'Claude Duet', 'users', 'rose', { type: 'app', path: 'https://claude.ai/duet', focus: { title: 'Duet' } }),
        T('cl-ask', 'Hỏi về phần đang chọn', 'search', 'violet', { type: 'ai', target: 'claude-desktop', send: false, text: 'Giải thích ngắn gọn phần sau, nêu điểm cần chú ý và việc nên làm tiếp:\n\n{selection}' }),
        T('cl-task', 'Giao việc cho Cowork', 'clipboard', 'amber', { type: 'prompt', target: 'claude-cowork', send: false, template: 'Việc cần làm: ⟨mô tả việc⟩.\nDùng tài liệu: ⟨file, thư mục hoặc nguồn⟩.\nĐầu ra: ⟨định dạng và nơi lưu⟩.\nXong khi: ⟨tiêu chí hoàn thành⟩.\nChưa rõ thì hỏi tôi trước khi làm.' }),
        T('cl-fix', 'Giao việc cho Code', 'bug', 'gold', { type: 'prompt', target: 'claude-code', send: false, template: 'Dự án: ⟨tên hoặc thư mục⟩.\nViệc: ⟨sửa lỗi hoặc tính năng⟩.\nGiữ nguyên: ⟨phần không được đổi⟩.\nXong khi: test liên quan đều qua và nói rõ phần chưa kiểm chứng.' }),
        T('cl-artifacts', 'Artifacts', 'layers', 'indigo', url('https://claude.ai/artifacts')),
        T('cl-projects', 'Projects', 'folder', 'indigo', url('https://claude.ai/projects')),
        T('cl-web-code', 'Code trên web', 'globe', 'blue', url('https://claude.ai/code')),
        T('cl-customize', 'Skill và kết nối', 'plug', 'teal', url('https://claude.ai/customize')),
        T('cl-usage', 'Hạn mức đã dùng', 'gauge', 'green', url('https://claude.ai/settings/usage')),
        T('cl-new', 'Claude có gì mới', 'bell', 'slate', url('https://claude.com/changelog')),
        T('cl-cli', 'Code trong terminal', 'terminal', 'slate', { type: 'app', path: 'cmd.exe', args: '/k claude' }),
        T('cl-cli-c', 'Terminal: làm tiếp', 'undo', 'slate', { type: 'app', path: 'cmd.exe', args: '/k claude --continue' }),
      ],
    },
    {
      id: 'money', name: 'Tài chính', icon: 'trending',
      tiles: [
        T('cafef', 'CafeF', 'trending', 'green', url('https://cafef.vn/')),
        T('vietstock', 'Vietstock', 'chart', 'blue', url('https://finance.vietstock.vn/')),
        T('gold', 'Giá vàng SJC', 'coins', 'gold', url('https://sjc.com.vn/')),
        T('fx', 'Tỷ giá VCB', 'wallet', 'teal', url('https://portal.vietcombank.com.vn/Personal/TG/Pages/ty-gia.aspx')),
        T('gfin', 'Google Finance', 'globe', 'indigo', url('https://www.google.com/finance/')),
        T('budget', 'Sổ chi tiêu', 'table', 'amber', url('https://docs.google.com/spreadsheets/')),
      ],
    },
    {
      id: 'pc', name: 'Máy tính', icon: 'monitor',
      tiles: [
        T('desk-l', 'Desktop trái', 'arrowLeft', 'indigo', keys('Ctrl+Win+Left')),
        T('desk-r', 'Desktop phải', 'arrowRight', 'indigo', keys('Ctrl+Win+Right')),
        T('desk-new', 'Desktop mới', 'plus', 'indigo', keys('Ctrl+Win+D')),
        T('snap-l', 'Ghim trái', 'panelLeft', 'blue', keys('Win+Left')),
        T('snap-r', 'Ghim phải', 'panelRight', 'blue', keys('Win+Right')),
        T('maximize', 'Phóng to', 'maximize', 'blue', keys('Win+Up')),
        T('explorer', 'File Explorer', 'folder', 'amber', sys('explorer')),
        T('taskmgr', 'Task Manager', 'cpu', 'slate', sys('taskmgr')),
        T('settings', 'Cài đặt', 'sliders', 'slate', sys('settings')),
        T('cliphist', 'Lịch sử clipboard', 'clipboard', 'violet', sys('clipboard')),
        T('monitor-off', 'Tắt màn hình', 'moon', 'slate', sys('monitoroff')),
        T('play', 'Phát / Dừng', 'play', 'rose', media('playpause')),
      ],
    },
  ],

  dock: [
    T('d-desktop', 'Hiện desktop', 'home', 'slate', sys('showdesktop')),
    T('d-tasks', 'Đa nhiệm', 'grid', 'slate', sys('taskview')),
    T('d-left', 'Desktop trái', 'arrowLeft', 'slate', keys('Ctrl+Win+Left')),
    T('d-right', 'Desktop phải', 'arrowRight', 'slate', keys('Ctrl+Win+Right')),
    T('d-voldn', 'Nhỏ', 'volumeDown', 'slate', media('voldown')),
    T('d-mute', 'Tắt tiếng', 'volumeX', 'slate', media('mute')),
    T('d-volup', 'To', 'volumeUp', 'slate', media('volup')),
    T('d-lock', 'Khóa máy', 'lock', 'slate', sys('lock')),
  ],

  // Dải nút theo ngữ cảnh: đổi theo ứng dụng đang mở trên PC (so khớp tên tiến trình / tiêu đề, regex).
  contexts: [
    {
      id: 'ctx-excel', name: 'Excel', match: { process: '^EXCEL$' },
      tiles: [
        T('x-save', 'Lưu', 'save', 'green', keys('Ctrl+S')),
        T('x-filter', 'Bộ lọc', 'filter', 'green', keys('Ctrl+Shift+L')),
        T('x-sum', 'Tổng nhanh', 'sigma', 'green', keys('Alt+=')),
        T('x-format', 'Định dạng ô', 'sliders', 'green', keys('Ctrl+1')),
        T('x-find', 'Tìm', 'search', 'green', keys('Ctrl+F')),
        T('x-undo', 'Hoàn tác', 'undo', 'slate', keys('Ctrl+Z')),
      ],
    },
    {
      id: 'ctx-ai', name: 'Đang chat với AI', match: { process: 'chrome|msedge|firefox|brave|opera|claude', title: 'Claude|ChatGPT|Gemini' },
      tiles: [
        T('a-send', 'Gửi', 'send', 'gold', keys('Enter')),
        T('a-nl', 'Xuống dòng', 'cornerDownLeft', 'slate', keys('Shift+Enter')),
        T('a-stop', 'Dừng', 'square', 'rose', keys('Esc')),
        T('a-short', 'Ngắn hơn', 'minimize', 'violet', { type: 'text', enter: true, text: 'Viết lại câu trả lời trên ngắn hơn một nửa, giữ ý chính.' }),
        T('a-table', 'Thành bảng', 'table', 'violet', { type: 'text', enter: true, text: 'Trình bày lại câu trả lời trên thành bảng.' }),
        T('a-check', 'Tự kiểm tra', 'check', 'violet', { type: 'text', enter: true, text: 'Kiểm tra lại câu trả lời trên: chỉ ra chỗ sai, chỗ thiếu căn cứ, rồi đưa bản đã sửa.' }),
      ],
    },
    {
      // Phím tắt của Claude Code: code.claude.com/docs/en/interactive-mode
      id: 'ctx-claude-code', name: 'Claude Code', match: { process: 'WindowsTerminal|^cmd$|powershell|pwsh|conhost', title: 'claude|✳' },
      tiles: [
        T('cc-send', 'Gửi', 'send', 'gold', keys('Enter')),
        T('cc-stop', 'Dừng', 'square', 'rose', keys('Esc')),
        T('cc-mode', 'Đổi chế độ', 'refresh', 'violet', keys('Shift+Tab')),
        T('cc-model', 'Đổi model', 'cpu', 'violet', keys('Alt+P')),
        T('cc-log', 'Xem chi tiết', 'list', 'slate', keys('Ctrl+O')),
        T('cc-bg', 'Cho chạy nền', 'layers', 'slate', keys('Ctrl+B')),
        T('cc-usage', '/usage', 'gauge', 'green', { type: 'text', enter: true, text: '/usage' }),
        T('cc-compact', '/compact', 'minimize', 'green', { type: 'text', enter: true, text: '/compact' }),
      ],
    },
    {
      id: 'ctx-word', name: 'Word', match: { process: '^WINWORD$' },
      tiles: [
        T('w-save', 'Lưu', 'save', 'blue', keys('Ctrl+S')),
        T('w-bold', 'Đậm', 'bold', 'blue', keys('Ctrl+B')),
        T('w-italic', 'Nghiêng', 'italic', 'blue', keys('Ctrl+I')),
        T('w-find', 'Tìm & thay', 'search', 'blue', keys('Ctrl+H')),
        T('w-undo', 'Hoàn tác', 'undo', 'slate', keys('Ctrl+Z')),
      ],
    },
    {
      id: 'ctx-meet', name: 'Họp trực tuyến', match: { process: 'Zoom' },
      tiles: [
        T('m-mic', 'Mic', 'mic', 'rose', keys('Alt+A')),
        T('m-cam', 'Camera', 'video', 'rose', keys('Alt+V')),
        T('m-share', 'Chia sẻ', 'monitor', 'blue', keys('Alt+S')),
        T('m-hand', 'Giơ tay', 'hand', 'amber', keys('Alt+Y')),
      ],
    },
    {
      id: 'ctx-teams', name: 'Teams', match: { process: 'Teams|ms-teams' },
      tiles: [
        T('t-mic', 'Mic', 'mic', 'rose', keys('Ctrl+Shift+M')),
        T('t-cam', 'Camera', 'video', 'rose', keys('Ctrl+Shift+O')),
        T('t-hand', 'Giơ tay', 'hand', 'amber', keys('Ctrl+Shift+K')),
      ],
    },
    {
      id: 'ctx-explorer', name: 'File Explorer', match: { process: '^explorer$', title: '.' },
      tiles: [
        T('e-new', 'Thư mục mới', 'folderPlus', 'amber', keys('Ctrl+Shift+N')),
        T('e-rename', 'Đổi tên', 'pen', 'amber', keys('F2')),
        T('e-path', 'Thanh địa chỉ', 'link', 'amber', keys('Ctrl+L')),
        T('e-up', 'Lên một cấp', 'arrowUp', 'slate', keys('Alt+Up')),
      ],
    },
  ],

  // Ngày đáng nhớ: lunar = âm lịch "ngày/tháng", solar = dương lịch. remind = báo trước bao nhiêu ngày.
  events: [
    { name: 'Tết Nguyên Đán', lunar: '1/1', remind: 30 },
    { name: 'Rằm tháng Giêng', lunar: '15/1', remind: 7 },
    { name: 'Giỗ Tổ Hùng Vương', lunar: '10/3', remind: 7 },
    { name: 'Tết Trung thu', lunar: '15/8', remind: 10 },
    { name: 'Ông Công Ông Táo', lunar: '23/12', remind: 7 },
    { name: 'Quốc khánh', solar: '2/9', remind: 7 },
  ],
};
