'use strict';
// Skill router data: task families → the skills that do them.
//
// Your own preferences and private skills do not go here. Put them in ~/.claude/promptgate/skill-intents.json:
//   { "intents": [ { "id": "video", "use": ["my-video-skill", "hyperframes"] } ] }
// An entry with a built-in id changes only the fields you give; a new id adds a family (needs strong and use).
//
//   id, vi, en   name of the family (vi/en are shown to the user as the reason)
//   strong       regex source; one match is enough to pick the family
//   weak         regex source; adds weight, never enough alone
//   need / not   the family is dropped unless `need` matches / when `not` matches
//   p            0..3, how specific the family is (breaks ties: "slides" beats "build something")
//   use          skills in order of preference; the first one available in the session is taken
//   more         helpers, offered as "if needed" when nothing else was
//
// Matching is Unicode-aware on whole words; text typed without Vietnamese accents is compared without accents.
// Near-duplicates are settled here on purpose: superpowers:* over beads-superpowers:* (which needs the bd
// tracker).

const MAKE = '(?:làm|tạo|dựng|xây dựng|xây|viết|lập trình|thiết kế|sản xuất|buil[dt]?|make|create|develop|code|design|produce)';
const APP = '(?:web ?app|app|ứng dụng|phần mềm|công cụ|tool|website|trang web|web|nền tảng|hệ thống|extension|platform|software|mvp|plugin|add-?on|add-?in|saas)';
const MAIL = '(?:e-?mails?|mails?|thư)';

const INTENTS = [
  // ---- documents
  { id: 'slides', vi: 'làm slide', en: 'slides', p: 3, strong: 'slides?|power ?point|pptx?|thuyết trình|trình chiếu|(?:pitch|slide|owner|report)[- ]?decks?|decks?', weak: 'presentation|template', use: ['presentation:presentation', 'anthropic-skills:pptx'], more: ['humanizer:humanizer'] },
  { id: 'excel', vi: 'file Excel', en: 'Excel file', p: 3, strong: 'excel|execl|xlsx?|spreadsheets?|bảng tính', weak: 'csv|công thức|formula', use: ['anthropic-skills:xlsx'] },
  { id: 'word', vi: 'file Word', en: 'Word file', p: 3, strong: 'docx|(?:file|bản|microsoft|ms) word|word (?:file|document|doc)', use: ['anthropic-skills:docx'] },
  { id: 'pdf', vi: 'file PDF', en: 'PDF file', p: 2, strong: 'pdf', use: ['anthropic-skills:pdf'], more: ['pdf-viewer:view-pdf'] },
  { id: 'google', vi: 'Google Docs/Sheets/Forms', en: 'Google files', p: 3, strong: 'google (?:forms?|sheets?|docs?|slides?|drive)', use: ['anthropic-skills:google-workspace', 'ecc:google-workspace-ops'] },
  { id: 'manual', vi: 'viết tài liệu hướng dẫn', en: 'documentation', p: 1, strong: 'readme|tài liệu (?:kỹ thuật|hướng dẫn|api)|hướng dẫn sử dụng|documentation|user guide', use: ['engineering:documentation'] },

  // ---- writing
  { id: 'humanize', vi: 'viết cho tự nhiên', en: 'natural writing', p: 3, strong: 'giống ai viết|giọng ai|văn ai|humani[sz]er?|tự nhiên hơn|giống người viết|bớt máy móc|sounds? (?:like (?:an? )?)?(?:ai|human|natural)', not: 'layout|giao diện|landing page', use: ['humanizer:humanizer', 'anthropic-skills:humanizer'] },
  { id: 'voice', vi: 'giọng văn thương hiệu', en: 'brand voice', p: 2, strong: 'brand voice|tone of voice|giọng (?:văn|thương hiệu)', use: ['brand-voice:brand-voice-enforcement', 'voice-dna-creator:voice-dna-creator'] },
  { id: 'mail-guest', vi: 'trả lời khách', en: 'customer reply', p: 3, strong: `(?:trả lời|viết|soạn|gửi|reply|draft|write|answer)[^.\\n]{0,40}(?:khách|guests?|customers?)`, need: `${MAIL}|phàn nàn|khiếu nại|xin lỗi|complain\\w*|apolog\\w*|ticket`, use: ['customer-support:draft-response'], more: ['humanizer:humanizer'] },
  { id: 'mail-team', vi: 'thư nội bộ', en: 'internal message', p: 2, strong: `(?:viết|soạn|gửi|trả lời|draft|write|reply)[^.\\n]{0,30}${MAIL}|${MAIL} (?:ngắn|gửi|cho|nội bộ)|memo|thông báo nội bộ`, need: 'nhân viên|sếp|boss|team|bộ phận|nội bộ|department|gm|staff|owners?|chủ đầu tư|đồng nghiệp|colleagues?', use: ['anthropic-skills:internal-comms', 'internal-comms'], more: ['humanizer:humanizer'] },
  { id: 'mail-any', vi: 'viết email', en: 'email', p: 1, strong: `(?:viết|soạn|draft|write)[^.\\n]{0,20}${MAIL}`, use: ['humanizer:humanizer'] },
  { id: 'mail-series', vi: 'chuỗi email marketing', en: 'email sequence', p: 3, strong: 'welcome e-?mails?|e-?mail (?:sequence|series|campaign)|chuỗi email|newsletters?|drip', use: ['marketing:email-sequence'] },
  { id: 'inbox', vi: 'xử lý hộp thư', en: 'inbox', p: 2, strong: 'hộp thư đến|inbox|spam|(?:lọc|phân loại|dọn) (?:e-?)?mails?', use: ['small-business:inbox-manager', 'ecc:email-ops'] },
  { id: 'article', vi: 'viết bài dài', en: 'article', p: 2, strong: '(?:viết|soạn|sửa|biên tập)[^.\\n]{0,12}bài(?! đăng)(?: viết)?|blog|articles?', use: ['content-research-writer', 'ecc:article-writing'], more: ['humanizer:humanizer'] },
  { id: 'translate', vi: 'dịch nội dung', en: 'translation', p: 1, strong: '(?<!(?:giao|chiến|phiên|du) )dịch(?! (?:vụ|bệnh|chuyển|tễ))|translat\\w*', use: ['searchfit-seo:translate-content', 'searchfit-seo:content-translation'], more: ['humanizer:humanizer'] },

  // ---- design
  { id: 'web-design', vi: 'thiết kế giao diện', en: 'interface design', p: 2, strong: 'giao diện|lay ?out|landing page|redesign|ui|ux|mobile layout|responsive|(?:look|nhìn|trông)[^.\\n]{0,20}(?:professional|chuyên nghiệp|premium|giống ai|international)', weak: 'website|trang web|đẹp|web', use: ['design-taste-frontend:design-taste-frontend', 'hallmark', 'ecc:frontend-design-direction'], more: ['huashu-design'] },
  { id: 'poster', vi: 'thiết kế hình ảnh', en: 'graphic design', p: 2, strong: `poster|banner|infographic|tờ rơi|flyer|ảnh bìa|thumbnail|standee|thiệp|brochure|${MAKE}[^.\\n]{0,25}(?:logo|hình|ảnh|menu|bìa)`, use: ['anthropic-skills:canvas-design', 'canvas-design'] },
  { id: 'sharpen', vi: 'làm nét ảnh', en: 'image enhancement', p: 3, strong: 'làm nét|upscale|ảnh (?:mờ|vỡ)|tăng độ phân giải|enhance (?:the |this )?(?:image|photo|screenshot)', use: ['image-enhancer'] },
  { id: 'figma', vi: 'Figma', en: 'Figma', p: 3, strong: 'figma|figjam', use: ['figma:figma-use'], more: ['figma:figma-design-to-code'] },
  { id: 'chart', vi: 'vẽ biểu đồ', en: 'charts', p: 2, strong: 'biểu đồ|đồ thị|charts?|graphs?|data ?viz|heatmap|visuali[sz]\\w*', use: ['dataviz'], more: ['data:create-viz'] },
  { id: 'dashboard', vi: 'dashboard', en: 'dashboard', p: 2, strong: 'dashboards?|power ?bi', use: ['data:build-dashboard'], more: ['dataviz'] },

  // ---- video
  { id: 'video-copy', vi: 'làm lại theo video mẫu', en: 'recreate a video', p: 3, strong: '(?:bóc|copy|tái tạo|reverse|recreate|remake|clone|phân tích|giống)[^.\\n]{0,30}(?:video|clip|reel)|(?:video|clip|reel)[^.\\n]{0,40}(?:giống vậy|như vậy|how to make|làm sao để làm)', use: ['reverse-any-video'], more: ['agent-reach'] },
  { id: 'video-save', vi: 'tải video', en: 'video download', p: 3, strong: '(?:tải|download|lưu)[^.\\n]{0,15}(?:video|clip|youtube)', use: ['video-downloader'], more: ['agent-reach'] },
  { id: 'captions', vi: 'phụ đề', en: 'captions', p: 3, strong: 'phụ đề|subtitles?|srt|captions? (?:cho|vào|for|to|on) (?:the |this )?(?:video|clip)', use: ['embedded-captions'], more: ['media-use'] },
  { id: 'audio', vi: 'giọng đọc và nhạc nền', en: 'voice and music', p: 2, strong: '(?:dựng|làm|tạo|phối|soạn) (?:lại )?nhạc|lồng tiếng|giọng đọc|voice ?overs?|thuyết minh|text to speech|tts|nhạc nền|sound effects?|(?:my|ai) voice', use: ['media-use', 'hyperframes-audio'] },
  { id: 'video', vi: 'dựng video', en: 'video', p: 2, strong: `(?:${MAKE}|render|edit|cắt|ghép|chỉnh)[^.\\n]{0,40}(?:videos?|clips?|phim|reels?|shorts?|trailers?|hoạt hình|animation)|(?:một|1) (?:video|clip) (?:một|về|cảnh|quay|giới thiệu)|clip sẽ|video ngắn|motion graphics?|explainer`, use: ['hyperframes', 'general-video'], more: ['faceless-explainer'] },

  // ---- marketing and sales
  { id: 'social', vi: 'bài đăng mạng xã hội', en: 'social posts', p: 2, strong: '(?:bài|lịch|nội dung) (?:đăng|post)|(?:viết|làm|tạo|write|create|draft)[^.\\n]{0,25}(?:posts?|captions?)|(?:mô tả|tiêu đề|descriptions?|captions?|titles?|hashtags?)[^.\\n]{0,30}(?:youtube|tiktok|facebook|instagram|linkedin)|content (?:calendar|plan)|social media|linkedin|linkindl?n?|viral', weak: 'facebook|instagram|threads|pinterest|tiktok|youtube|post', use: ['small-business:social-content-engine', 'marketing:draft-content'], more: ['postiz:postiz'] },
  { id: 'campaign', vi: 'kế hoạch marketing', en: 'marketing plan', p: 1, strong: 'marketing|chiến dịch|campaigns?|quảng cáo|promote|quảng bá|(?:không có|chưa có|tăng) (?:đơn|khách|doanh thu|sale)|go[- ]to[- ]market', use: ['marketing:campaign-plan'], more: ['small-business:growth-pulse'] },
  { id: 'seo', vi: 'SEO', en: 'SEO', p: 3, strong: 'seo|search console|từ kho[áa]|keywords?|lên top google|sitemap|schema markup', use: ['searchfit-seo:seo-audit', 'marketing:seo-audit'], more: ['searchfit-seo:keyword-clustering'] },
  { id: 'reviews', vi: 'phản hồi đánh giá', en: 'guest reviews', p: 3, strong: 'trip ?advisor|(?:google|guest|ota|booking)[^.\\n]{0,10}reviews?|(?:trả lời|phản hồi|reply)[^.\\n]{0,15}(?:reviews?|đánh giá)', use: ['small-business:review-reputation', 'customer-support:draft-response'] },
  { id: 'proposal', vi: 'thư chào giá', en: 'proposal', p: 2, strong: 'proposals?|chào giá|đề xuất hợp tác|báo giá cho khách', use: ['small-business:proposal-builder', 'sales:create-an-asset'] },
  { id: 'leads', vi: 'tìm khách hàng', en: 'lead finding', p: 2, strong: 'cold (?:e-?mails?|outreach)|outreach|tìm khách hàng|prospects?|leads', use: ['small-business:lead-finder', 'sales:draft-outreach'] },
  { id: 'naming', vi: 'đặt tên, tên miền', en: 'naming', p: 3, strong: 'tên miền|domain names?|đặt tên (?:app|thương hiệu|web|công ty|cho)|brand name', use: ['domain-name-brainstormer'] },

  // ---- research and data
  { id: 'market', vi: 'nghiên cứu thị trường', en: 'market research', p: 2, strong: 'thị trường|đối thủ|competitors?|competitive', use: ['ecc:market-research', 'product-management:competitive-brief'], more: ['anthropic-skills:deep-research'] },
  { id: 'research', vi: 'nghiên cứu sâu', en: 'deep research', p: 1, strong: 'nghiên cứu|rese?a?r?a?ch|tìm hiểu|khảo sát', use: ['anthropic-skills:deep-research', 'ecc:deep-research'], more: ['ecc:market-research'] },
  { id: 'social-link', vi: 'đọc link mạng xã hội', en: 'social link', p: 1, strong: '(?:instagram\\.com|tiktok\\.com|facebook\\.com/(?:share|reel|watch|groups)|fb\\.watch|youtu\\.be|youtube\\.com/(?:watch|shorts)|threads\\.(?:net|com)|x\\.com)', need: 'xem|tìm hiểu|nghiên cứu|video|learn|research|watch|này', use: ['agent-reach'] },
  { id: 'scrape', vi: 'lấy dữ liệu web', en: 'web scraping', p: 3, strong: 'scrap(?:e|er|ing)|crawl\\w*|cào dữ liệu|lấy dữ liệu (?:từ )?(?:web|trang)|thu thập dữ liệu', use: ['brightdata-plugin:scrape', 'apify:apify-ultimate-scraper'], more: ['ecc:data-scraper-agent'] },
  { id: 'data', vi: 'phân tích số liệu', en: 'data analysis', p: 2, strong: 'phân tích (?:dữ liệu|số liệu)|analy[sz]e (?:the |this |my )?data|data analysis|thống kê', use: ['data:analyze'], more: ['dataviz'] },
  { id: 'stocks', vi: 'quét chứng khoán VN', en: 'VN stock scan', p: 3, strong: 'vn-?index|vn ?100|cổ phiếu|chứng khoán|backtest', use: ['vn100-trading-system:vn100-trading-system'] },
  { id: 'learn', vi: 'giải thích cho hiểu', en: 'explanation', p: 1, strong: 'giải thích (?:cho tôi |giúp tôi )?(?:về|cách|tại sao|vì sao|khái niệm)|explain (?:how|why|what)|dạy tôi|teach me|eli5', use: ['anthropic-skills:learn'] },

  // ---- hotel and business operations
  { id: 'contract', vi: 'soát hợp đồng', en: 'contract review', p: 3, strong: '(?:soát|xem|review|kiểm tra|đọc|đánh giá)[^.\\n]{0,20}(?:hợp đồng|contracts?|agreements?|thoả thuận|thỏa thuận)', use: ['legal:review-contract', 'small-business:contract-review'] },
  { id: 'nda', vi: 'soát NDA', en: 'NDA triage', p: 3, strong: 'nda|bảo mật thông tin', use: ['legal:triage-nda'] },
  { id: 'compliance', vi: 'tuân thủ pháp lý', en: 'compliance', p: 2, strong: 'tuân thủ|compliance|pháp lý|nghị định|pccc|giấy phép|quy định pháp luật', use: ['legal:compliance-check', 'operations:compliance-tracking'] },
  { id: 'sop', vi: 'viết quy trình, SOP', en: 'SOP', p: 2, strong: 'sops?|quy trình (?:vận hành|làm việc|nhận|phục vụ|xử lý)|raci|process doc\\w*|checklist vận hành', use: ['operations:process-doc'], more: ['operations:runbook'] },
  { id: 'risk', vi: 'đánh giá rủi ro', en: 'risk assessment', p: 2, strong: 'đánh giá rủi ro|risk (?:assessment|register|matrix)', use: ['operations:risk-assessment'] },
  { id: 'vendor', vi: 'so sánh nhà cung cấp', en: 'vendor review', p: 2, strong: 'nhà cung cấp|vendors?|suppliers?', use: ['operations:vendor-review'] },
  { id: 'report', vi: 'báo cáo định kỳ', en: 'status report', p: 1, strong: 'báo cáo (?:tuần|tháng|ngày|tình hình|tiến độ)|(?:weekly|monthly|status) report', use: ['operations:status-report'] },
  { id: 'hiring', vi: 'tuyển dụng', en: 'hiring', p: 3, strong: 'tuyển (?:dụng|nhân|người|trưởng)|job (?:posts?|descriptions?|ads?)|mô tả công việc|jd|hiring', use: ['small-business:job-post-builder', 'human-resources:recruiting-pipeline'] },
  { id: 'interview', vi: 'phỏng vấn', en: 'interview kit', p: 2, strong: 'câu hỏi phỏng vấn|phỏng vấn ứng viên|interview (?:questions?|guide|kit|prep)', use: ['human-resources:interview-prep'] },
  { id: 'cv', vi: 'hồ sơ cá nhân', en: 'resume', p: 2, strong: '(?:cv|resume|hồ sơ xin việc) (?:của tôi|cho tôi)|my (?:cv|resume)|upwork profile', use: ['tailored-resume-generator'] },
  { id: 'performance', vi: 'đánh giá nhân viên', en: 'performance review', p: 2, strong: 'đánh giá (?:nhân viên|hiệu suất|nhân sự)|performance (?:reviews?|appraisals?)|form đánh giá|pdp', use: ['human-resources:performance-review'] },
  { id: 'budget', vi: 'phân tích ngân sách', en: 'budget variance', p: 2, strong: 'ngân sách|variance|chênh lệch[^.\\n]{0,15}(?:chi phí|budget)|p&l|pnl|gop|ebitda|báo cáo tài chính', weak: 'budget|doanh thu|chi phí', use: ['finance:variance-analysis'], more: ['finance:financial-statements'] },
  { id: 'cash', vi: 'dòng tiền', en: 'cash flow', p: 2, strong: 'dòng tiền|cash ?flow', use: ['small-business:cash-flow-snapshot'] },
  { id: 'reconcile', vi: 'đối chiếu sổ sách', en: 'reconciliation', p: 3, strong: 'đối (?:chiếu|soát) (?:số liệu|sổ|công nợ|ngân hàng|doanh thu)|reconcil\\w*', use: ['finance:reconciliation'] },
  { id: 'invoices', vi: 'sắp xếp hoá đơn', en: 'invoices', p: 2, strong: 'ho[áa] đơn|hóa đơn|invoices?|receipts?', use: ['invoice-organizer'] },
  { id: 'spec', vi: 'viết đặc tả', en: 'spec', p: 2, strong: 'prd|đặc tả|user stor(?:y|ies)|product spec', use: ['product-management:write-spec'] },

  // ---- code
  { id: 'debug', vi: 'tìm nguyên nhân lỗi', en: 'debugging', p: 2.2, strong: 'lỗi|(?:chưa|không) (?:log ?in|vào|cài|tải|gửi|bấm|lưu|upload) được|tìm (?:ra )?nguyên nhân|bugs?|errors?|exception|crash\\w*|traceback|fatal|err_\\w+|(?:chưa|không) (?:chạy|hoạt động|vô|hiện|lên|nghe|mở|đăng nhập|kết nối)(?: được)?|cannot|can\'?t|failed|not working|broken|bị (?:treo|đơ|hư|hỏng)|quá chậm|chậm quá|fix (?:this|it|the)', use: ['superpowers:systematic-debugging', 'engineering:debug'] },
  { id: 'feature', vi: 'thêm tính năng, viết test trước', en: 'feature with tests first', p: 1, strong: 'thêm (?:tính năng|chức năng|nút|trường|màn hình|phần|import|export|nhật ký)|nâng cấp (?:app|web|phần mềm)|refactor|viết test|unit tests?|tdd|implement|add (?:a |an |the )?(?:feature|button|field|screen)', use: ['superpowers:test-driven-development'], more: ['ecc:feature-dev'] },
  { id: 'build', vi: 'lên ý tưởng rồi xây app', en: 'design before building', p: 1, strong: `(?:${MAKE}|hoàn (?:thành|thiện))[^.\\n]{0,40}${APP}|app[^.\\n]{0,20}(?:mới|hoàn chỉnh)`, use: ['superpowers:brainstorming', 'superpowers:writing-plans', 'ecc:plan'], more: ['superpowers:writing-plans'] },
  { id: 'plan', vi: 'lập kế hoạch triển khai', en: 'implementation plan', p: 2, strong: 'implementation plan|lên plan|(?:lên|lập) kế hoạch (?:code|triển khai|xây|làm app|dự án)|kế hoạch triển khai|tech(?:nical)? plan', use: ['superpowers:writing-plans', 'ecc:plan'] },
  { id: 'deploy', vi: 'đưa lên mạng', en: 'deployment', p: 2, strong: 'deploy\\w*|deloy|triển khai lên|netlify|vercel|render free|onrender|lên (?:server|host|production)|hosting|docker', use: ['engineering:deploy-checklist', 'ecc:deployment-patterns'] },
  { id: 'git', vi: 'GitHub', en: 'GitHub', p: 2, strong: 'git (?:push|commit|remote|pull|merge|init)|(?:push|đẩy|up|upload|đưa)[^.\\n]{0,15}git ?hub|gift ?hub|pull requests?', weak: 'github|repo', use: ['ecc:github-ops', 'ecc:git-workflow'] },
  { id: 'review', vi: 'soát code', en: 'code review', p: 3, strong: '(?:review|soát|đánh giá|xem lại) (?:lại )?(?:code|mã|pr|diff|pull request)|code review', use: ['code-review', 'ecc:code-review'] },
  { id: 'security', vi: 'kiểm tra bảo mật', en: 'security review', p: 3, strong: 'lỗ hổng bảo mật|security (?:hole|loophole)s?|vulnerab\\w*|pentest|owasp|(?:kiểm tra|rà soát|review|audit)[^.\\n]{0,15}(?:bảo mật|security)', use: ['security-review', 'ecc:security-review'] },
  { id: 'web-test', vi: 'chạy thử web', en: 'web testing', p: 2, strong: 'playwright|e2e|(?:test|kiểm tra|chạy thử)[^.\\n]{0,25}(?:trên |bằng |qua )?chrome|chrome[^.\\n]{0,20}test', use: ['webapp-testing', 'ecc:browser-qa'] },
  { id: 'mysql', vi: 'MySQL', en: 'MySQL', p: 2.5, strong: 'my ?sql|mariadb|heidi ?sql', use: ['ecc:mysql-patterns', 'planetscale:mysql'], more: ['data:sql-queries'] },
  { id: 'database', vi: 'cơ sở dữ liệu', en: 'database', p: 2, strong: 'cơ sở dữ liệu|sql|postgres\\w*|migrations?|stored procedures?|erd|supabase|truy vấn', weak: 'database|schema|neon|view|bảng', use: ['ecc:postgres-patterns', 'data:sql-queries'], more: ['ecc:database-migrations'] },
  { id: 'android', vi: 'app Android', en: 'Android app', p: 2, strong: 'android|apk|kotlin|z ?fold', use: ['ecc:android-clean-architecture', 'ecc:kotlin-patterns'] },
  { id: 'claude-app', vi: 'app dùng Claude API', en: 'app on the Claude API', p: 3, strong: `(?:claude|anthropic) api|agent sdk|chat ?bots?|(?:${MAKE}|xây dựng được)[^.\\n]{0,25}(?:ai )?agents?|prompt caching|rag`, use: ['claude-api'] },
  { id: 'mcp', vi: 'viết MCP server', en: 'MCP server', p: 3, strong: `mcp servers?|${MAKE}[^.\\n]{0,15}mcp`, use: ['anthropic-skills:mcp-builder', 'mcp-builder'] },
  { id: 'claude-config', vi: 'cấu hình Claude Code', en: 'Claude Code settings', p: 3, strong: 'settings\\.json|status ?line|hooks?|(?:cấu hình|cài đặt|configure)[^.\\n]{0,15}claude|plugins?[^.\\n]{0,25}(?:không|chưa) chạy|chưa chạy được[^.\\n]{0,15}plugins?', use: ['update-config'] },
  { id: 'make-skill', vi: 'đóng gói thành skill', en: 'skill creation', p: 3, strong: `(?:${MAKE}|lưu|save|đóng gói)[^.\\n]{0,40}(?:thành |as (?:an? )?)?(?:skills?|recipe)`, not: 'dùng skill|sử dụng skill', use: ['anthropic-skills:skill-creator', 'skill-creator'], more: ['superpowers:writing-skills'] },
  { id: 'prompt', vi: 'tối ưu prompt', en: 'prompt improvement', p: 3, strong: '(?:viết|sửa|tối ưu|cải thiện|optimi[sz]e|improve|write)[^.\\n]{0,20}prompts?', use: ['ecc:prompt-optimizer', 'promptgate:optimize'] },
  { id: 'codebase', vi: 'đọc hiểu mã nguồn', en: 'code reading', p: 2, strong: 'đọc (?:hiểu )?(?:code|repo|source|mã nguồn)|codebase', use: ['smart-explore:smart-explore', 'ecc:codebase-onboarding'] },
  { id: 'architecture', vi: 'thiết kế hệ thống', en: 'system design', p: 2, strong: 'kiến trúc (?:hệ thống|phần mềm)|system design', use: ['engineering:system-design', 'ecc:api-design'] },
  { id: 'incident', vi: 'xử lý sự cố', en: 'incident', p: 2, strong: 'server (?:sập|chết|down)|incident|site (?:is )?down', use: ['engineering:incident-response'] },
  { id: 'game', vi: 'làm game, Blender', en: 'games and Blender', p: 3, strong: 'games?|trò chơi|blender', use: ['patch'] },

  // ---- working with Claude
  { id: 'memory-import', vi: 'nạp bộ nhớ', en: 'memory import', p: 3, strong: '(?:nhập|import|load|nộp|nạp)[^.\\n]{0,30}(?:memor(?:y|ies)|bộ nhớ)|memor(?:y|ies)[^.\\n]{0,30}(?:nộp|nạp|load)', use: ['anthropic-skills:import-memory'] },
  { id: 'memory-tidy', vi: 'dọn bộ nhớ', en: 'memory cleanup', p: 3, strong: '(?:dọn|gộp|sắp xếp|consolidate|clean ?up)[^.\\n]{0,20}(?:memor(?:y|ies)|bộ nhớ)', use: ['anthropic-skills:consolidate-memory'] },
  { id: 'recall', vi: 'tìm lại việc cũ', en: 'past work', p: 3, strong: 'hôm qua (?:tôi|mình|em)|(?:tôi|mình) đã làm gì|tìm lại (?:phiên|file|chat|task|việc)|phiên cũ', use: ['nhat-ky-phien-lam-viec:nhat-ky-phien-lam-viec'] },
  { id: 'long-task', vi: 'việc dài nhiều bước', en: 'long task', p: 1, strong: 'đi ngủ|qua đêm|nhiều phiên|việc dài|multi-?session|checkpoint|trước khi (?:tôi )?/?compact', use: ['long-task-state:long-task-state'] },
  { id: 'files', vi: 'dọn tệp, thư mục', en: 'file tidying', p: 2, strong: '(?:dọn|sắp xếp|organi[sz]e|tidy)[^.\\n]{0,15}(?:files?|thư mục|folders?|tài liệu|tệp|ổ đĩa)|(?:file|tệp) trùng|duplicate files', use: ['file-organizer'] },
];

// Short skill or plugin names that are everyday words: they count as "you named it" only next to
// skill/plugin/kỹ năng, or typed as /name.
const COMMON = new Set(('agent agents aside brain brief brainstorm brainstorming checkpoint checkpoints compliance config connect context creative data dcf debug design ' +
  'deploy diagnose digest docs documentation doctor engineering evolve finance forecast general handoff history hook hooks industry init learn legal loop marketing morning open operations optimize ' +
  'plan pdf pptx docx xlsx patch phone postgres mysql pr presentation productivity projects promote prototype proxy prune restock review route router run sales schedule scrape scribe search security seo setup ' +
  'sessions sign simplify wizard sources standup start status steward taste tdd tearsheet test tests triage update video vitess webhooks workflow homnay').split(' '));

module.exports = { INTENTS, COMMON };
