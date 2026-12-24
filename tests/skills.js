#!/usr/bin/env node
'use strict';
// Skill router tests: index scan, prompt → skill choice, hook end-to-end, tray versions, install/uninstall.
// Uses a temp CLAUDE_CONFIG_DIR and a made-up skill set, so it never reads or writes the real ~/.claude.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'promptgate-skills-test-'));
const DESK = path.join(TMP, 'desktop');
process.env.CLAUDE_CONFIG_DIR = TMP;
process.env.CLAUDE_PLUGIN_ROOT = ROOT;
process.env.PROMPTGATE_DESKTOP_DIR = DESK;
delete process.env.CLAUDE_CODE_ENTRYPOINT; delete process.env.CLAUDE_CODE_SESSION_ATTENDED;

const S = require(path.join(ROOT, 'scripts/lib/skills.js'));
const { INTENTS } = require(path.join(ROOT, 'scripts/lib/skill-intents.js'));

let pass = 0, fail = 0;
function check(name, cond, extra) { if (cond) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + (extra ? '  → ' + extra : '')); } }
const put = (rel, txt) => { const p = path.join(TMP, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt); return p; };
const skill = (desc, extra) => `---\nname: x\ndescription: ${desc}\n${extra || ''}---\n\n# Body\n`;

// ---------------------------------------------------------------- index
console.log('index: scan every place skills live');
check('empty config dir → empty list, no crash', Array.isArray(S.scan()) && S.scan().length === 0);
put('skills/my-clip/SKILL.md', '\uFEFF' + skill('Make a clip').replace(/\n/g, '\r\n'));
put('skills/no-skill-here/readme.md', 'nothing');
put('skills/synced/bucket/pdf/SKILL.md', skill('"Read and write PDF files"'));
put('plugins/synced/bucket/demo/.claude-plugin/plugin.json', '{"name":"demo"}');
put('plugins/synced/bucket/demo/skills/old/SKILL.md', skill('old generation'));
put('plugins/synced/bucket/demo~g2/.claude-plugin/plugin.json', '{"name":"demo"}');
put('plugins/synced/bucket/demo~g2.meta.json', '{}');
put('plugins/synced/bucket/demo~g2/skills/fresh/SKILL.md', '---\nname: y\ndescription: >\n  Folded text\n  on two lines.\n---\n');
put('plugins/synced/bucket/demo~g2/skills/fresh/platforms/ios/SKILL.md', skill('nested, not a skill of its own'));
put('plugins/synced/bucket/demo~g2/skills/group/deep/SKILL.md', skill('grouped one level down'));
put('plugins/synced/bucket/demo~g2/skills/manual/SKILL.md', skill('typed only', 'disable-model-invocation: true\n'));
put('plugins/synced/bucket/demo~g2/commands/go.md', '---\ndescription: a command\n---\nrun');
const onDir = path.join(TMP, 'plugins/cache/on'), offDir = path.join(TMP, 'plugins/cache/off');
put('plugins/cache/on/skills/works/SKILL.md', skill('enabled plugin'));
put('plugins/cache/off/skills/hidden/SKILL.md', skill('disabled plugin'));
put('plugins/installed_plugins.json', JSON.stringify({ plugins: { 'on@m': [{ installPath: onDir }], 'off@m': [{ installPath: offDir }] } }));
put('settings.json', JSON.stringify({ enabledPlugins: { 'on@m': true, 'off@m': false }, theme: 'auto' }));
fs.mkdirSync(path.join(DESK, 'claude_1/rpm/a/b/plugin_1/.claude-plugin'), { recursive: true });
fs.writeFileSync(path.join(DESK, 'claude_1/rpm/a/b/plugin_1/.claude-plugin/plugin.json'), '{"name":"desk"}');
fs.mkdirSync(path.join(DESK, 'claude_1/rpm/a/b/plugin_1/skills/app-only'), { recursive: true });
fs.writeFileSync(path.join(DESK, 'claude_1/rpm/a/b/plugin_1/skills/app-only/SKILL.md'), skill('only in the desktop app store'));
const proj = path.join(TMP, 'project');
put('project/.claude/commands/today.md', '---\ndescription: project command\n---\n');
const scanned = S.scan({ cwd: proj });
const ids = new Map(scanned.map((s) => [s.id, s]));
check('personal skill, BOM + CRLF frontmatter', ids.has('my-clip') && ids.get('my-clip').desc === 'Make a clip', JSON.stringify(ids.get('my-clip')));
check('synced personal skill gets the anthropic-skills prefix, quotes dropped', ids.has('anthropic-skills:pdf') && ids.get('anthropic-skills:pdf').desc === 'Read and write PDF files');
check('newest plugin generation wins', ids.has('demo:fresh') && !ids.has('demo:old'));
check('folded description is joined', ids.get('demo:fresh').desc === 'Folded text on two lines.', ids.get('demo:fresh').desc);
check('SKILL.md nested inside a skill is ignored', !ids.has('demo:ios'));
check('skill grouped in a subfolder is found', ids.has('demo:deep'));
check('plugin command is listed', ids.has('demo:go'));
check('user-only skill is flagged', ids.get('demo:manual').userOnly === true);
check('enabled plugin in, disabled plugin out', ids.has('on:works') && !ids.has('off:hidden'));
check('desktop app plugin store is read', ids.has('desk:app-only'));
check('project command is found', ids.has('today'));
check('no duplicate ids', ids.size === scanned.length);

const built = S.buildIndex({ cwd: proj });
check('index is saved and loads back', S.loadIndex().skills.length === built.skills.length && built.skills.length === scanned.length);
check('fresh index is not stale; old one is', !S.isStale(S.loadIndex()) && S.isStale({ builtAt: '2020-01-01T00:00:00.000Z', skills: [] }) && S.isStale(null));

console.log('session list from the transcript');
const tr = put('t.jsonl', '{"type":"user"}\n' + JSON.stringify({ type: 'attachment', attachment: { type: 'skill_listing', names: ['a:b', 'my-clip'] } }) + '\n');
check('names are read', S.namesFromTranscript(tr) && S.namesFromTranscript(tr).has('a:b') && S.namesFromTranscript(tr).size === 2);
check('no list, no file, no path → null', S.namesFromTranscript(put('t2.jsonl', '{}\n')) === null && S.namesFromTranscript(path.join(TMP, 'nope')) === null && S.namesFromTranscript(undefined) === null);

// ---------------------------------------------------------------- choice
// The real ids this router points at, plus a few long-tail ones it only knows through names/descriptions.
const REAL = new Map();
for (const it of INTENTS) for (const id of [].concat(it.use, it.more || [])) REAL.set(id, { id, plugin: id.includes(':') ? id.split(':')[0] : '', desc: it.en });
for (const [id, desc] of [
  ['ecc:laravel-patterns', 'Laravel architecture patterns, routing, Eloquent ORM'], ['ecc:laravel-security', 'Laravel security best practices'],
  ['cloudinary:cloudinary-transformations', 'Create and debug Cloudinary transformations for images'], ['ecc:plan', 'Restate requirements and create an implementation plan'],
  ['data:validate-data', 'QA an analysis'], ['connect', 'Connect Claude to any app'], ['productivity:update', 'Sync tasks'], ['zsl:timesheet', 'Fill a timesheet'],
  ['engineering:architecture', 'Write an ADR'], ['ecc:ui-demo', 'Record UI demo videos'], ['anthropic-skills:explain-usage', 'Explain token usage'], ['ux-superpowers:jobs-to-be-done', 'Map jobs to be done'], ['zsl:ask-zsl', 'typed only'],
]) if (!REAL.has(id)) REAL.set(id, { id, plugin: id.includes(':') ? id.split(':')[0] : '', desc, userOnly: id === 'zsl:ask-zsl' });
REAL.delete('anthropic-skills:humanizer');   // gone from the machine; old prompts still name it
const SK = [...REAL.values()];
const pick = (t, o) => S.pick(t, Object.assign({ skills: SK }, o));
const top = (t, o) => { const r = pick(t, o); return r.picks.length ? r.picks[0].id : ''; };
const all = (t, o) => pick(t, o).picks.map((p) => p.id);

console.log('choice: silent when there is nothing to route');
for (const t of ['', '   ', 'ok', 'tiếp tục', 'Đồng ý, làm tiếp đi', '/model sonnet', '//viết slide', 'Đã đăng nhập, tiếp tục', 'Chỉ dùng clip có sẵn', 'npx wrangler secret put STRIPE_API_KEY', 'You have all Full access to do it Dont stop',
  '<scheduled-task name="x">làm slide</scheduled-task>', 'admin dang nhap la gi', 'được cho bảng portable', 'Có làm luôn với tôi nha.'])
  check('silent: ' + JSON.stringify(t.slice(0, 40)), all(t).length === 0, all(t).join(', '));

console.log('choice: you named it');
check('/plugin:skill', top('Xuất file cho đẹp /humanizer:humanizer') === 'humanizer:humanizer');
check('old prefix still finds the skill', top('Viết lại đoạn này /anthropic-skills:humanizer') === 'humanizer:humanizer', all('Viết lại đoạn này /anthropic-skills:humanizer').join());
check('"dùng skill X"', top('dùng skill hallmark làm trang giới thiệu quán') === 'hallmark');
check('distinctive name alone', top('chạy hyperframes cho đoạn mở đầu này nhé') === 'hyperframes');
check('plugin name → best skill inside it', top('Use Ecc để lên Plan và xây dựng App Hotel Pre Opening') === 'ecc:plan', all('Use Ecc để lên Plan và xây dựng App Hotel Pre Opening').join());
check('named action is reported', pick('dùng skill hallmark làm trang').action === 'named');
check('a common word is not a name', !all('làm data này cho tôi gọn lại nhé').includes('data:validate-data') && !all('connect cái máy in này giúp tôi với').includes('connect'));

console.log('choice: mistakes seen on real past prompts');
const never = (t, id) => check(`not ${id} ← ${t.slice(0, 60)}`, !all(t).includes(id), all(t).join(', '));
never('Mục tiêu: Oki làm Ngữ cảnh:   Đầu ra:', 'anthropic-skills:canvas-design');             // "c-ảnh" is not "ảnh"
never('Không cần rà soát lại, không thì cho tất cả agent làm việc', 'nhat-ky-phien-lam-viec:nhat-ky-phien-lam-viec');
never('được cho bảng portable', 'bang-motion');
never('Tiếp tục chỗ dừng khi có usage trở lại', 'anthropic-skills:explain-usage');
never('* 5 jobs are queued, ignore and clear it', 'ux-superpowers:jobs-to-be-done');
never('Bị các lỗi hiển thị và đang dính các thông tin demo', 'ecc:ui-demo');
never('I send the timesheet and the daily report every morning, please note', 'zsl:timesheet');
never('Orchestrated multi-platform architecture with responsive PWA', 'engineering:architecture');
never('PS C:\\> claude plugin update promptgate@promptgate re-records its version', 'productivity:update');
never('Please review the entire company and find any remaining loopholes', 'security-review');
never('Tôi thấy chưa ổn, tôi không xem được toàn bộ', 'superpowers:systematic-debugging');
never('Còn những bài viết mới thì lưu vào folder nào tôi không biết', 'content-research-writer');
check('a bare command line is left alone', all('claude plugin install cloudinary@cloudinary').length === 0 && all('pip install remotion --upgrade').length === 0, all('claude plugin install cloudinary@cloudinary').join());
check('"dùng skill timesheet" still counts as a name', top('dùng skill timesheet điền giúp tôi') === 'zsl:timesheet');
const pasted = 'Xem giúp tôi đoạn này nhé.\n' + 'Planned maintenance is held up by the coordination around it. '.repeat(14) + 'Compliance is easy.';
check('one word deep inside pasted material is not the task', all(pasted).length === 0, all(pasted).join(', '));

console.log('choice: Vietnamese and English tasks');
const CASES = [
  ['Làm slide thuyết trình kế hoạch 2027 cho chủ đầu tư', 'presentation:presentation'],
  ['lam slide thuyet trinh ke hoach cho sep', 'presentation:presentation'],
  ['Make a 10-slide pitch deck for the owners', 'presentation:presentation'],
  ['Tạo file Excel theo dõi công việc trước khai trương', 'anthropic-skills:xlsx'],
  ['Hoàn thành cuốn sách PDF bằng tiếng Việt', 'anthropic-skills:pdf'],
  ['Xuất bản Word docx cho hợp tác này', 'anthropic-skills:docx'],
  ['Tạo google form cho các bộ phận điền', 'anthropic-skills:google-workspace'],
  ['Viết lại đoạn này cho tự nhiên hơn, đừng giống AI viết', 'humanizer:humanizer'],
  ['Làm lại layout trang chủ, đừng nhìn giống AI', 'design-taste-frontend:design-taste-frontend'],
  ['Redesign the landing page so it looks premium', 'design-taste-frontend:design-taste-frontend'],
  ['Vẽ biểu đồ doanh thu theo tháng', 'dataviz'],
  ['Làm dashboard theo dõi năng lượng khách sạn', 'data:build-dashboard'],
  ['Làm video ngắn giới thiệu spa', 'hyperframes'],
  ['https://www.instagram.com/reel/ABC/ video này làm sao để làm giống vậy', 'reverse-any-video'],
  ['Tải video youtube này về máy giúp tôi', 'video-downloader'],
  ['Thêm phụ đề vào clip phỏng vấn', 'embedded-captions'],
  ['Viết 10 bài đăng LinkedIn cho tháng 1', 'small-business:social-content-engine'],
  ['Kiểm tra SEO cho website và từ khoá', 'searchfit-seo:seo-audit'],
  ['Trả lời email khách phàn nàn phòng ồn', 'customer-support:draft-response'],
  ['Viết email gửi nhân viên về lịch nghỉ Tết', 'anthropic-skills:internal-comms'],
  ['Nghiên cứu các mô hình spa trong khách sạn ở châu Á', 'anthropic-skills:deep-research'],
  ['Phân tích đối thủ cạnh tranh ở Đà Nẵng', 'ecc:market-research'],
  ['App bị lỗi không đăng nhập được, sửa giúp tôi', 'superpowers:systematic-debugging'],
  ['Error: listen EADDRINUSE when I start the server, fix it', 'superpowers:systematic-debugging'],
  ['Xây dựng app quản lý kho cho nhà hàng', 'superpowers:brainstorming'],
  ['Build a tool that tracks guest requests', 'superpowers:brainstorming'],
  ['Thêm tính năng tìm kiếm tên nhân viên vào trang đào tạo', 'superpowers:test-driven-development'],
  ['Deploy lên Netlify rồi gửi link', 'engineering:deploy-checklist'],
  ['Push lên GitHub giúp tôi', 'ecc:github-ops'],
  ['Review code phần thanh toán', 'code-review'],
  ['Viết hook trong settings.json để Claude tự chạy lint', 'update-config'],
  ['Lưu quy trình này thành skill để lần sau dùng lại', 'anthropic-skills:skill-creator'],
  ['Soát hợp đồng thuê mặt bằng này', 'legal:review-contract'],
  ['Viết SOP nhận phòng cho lễ tân', 'operations:process-doc'],
  ['Viết job description tuyển trưởng bộ phận buồng phòng', 'small-business:job-post-builder'],
  ['Phân tích chênh lệch ngân sách tháng 11 so với budget', 'finance:variance-analysis'],
  ['Trả lời review Tripadvisor của khách', 'small-business:review-reputation'],
  ['Quét VN100 xem cổ phiếu nào có setup', 'vn100-trading-system:vn100-trading-system'],
  ['Tạo một game bắt thú trên điện thoại', 'patch'],
  ['Tìm tên miền cho website bán hàng', 'domain-name-brainstormer'],
  ['Hôm qua tôi đã làm gì, tìm lại phiên cũ', 'nhat-ky-phien-lam-viec:nhat-ky-phien-lam-viec'],
  ['Tích hợp Claude API làm chatbot cho website', 'claude-api'],
  ['STart reseach about hotel maintenance software', 'anthropic-skills:deep-research'],
  ['hãy hoàn thành app này nhé: hệ thống nhắn tin cho khách sạn', 'superpowers:brainstorming'],
  ['A short description to upload Youtube', 'small-business:social-content-engine'],
  ['Một clip một cặp đôi đang ngồi ăn trà chiều trên tầng thượng', 'hyperframes'],
  ['Đã cài docker Desktop, không login được', 'superpowers:systematic-debugging'],
  ['Quét lỗ hổng bảo mật của app này', 'security-review'],
  ['xem và tìm nguyên nhân từ đâu để khắc phục liền', 'superpowers:systematic-debugging'],
  ['I cant open Analytics_Suite.html', 'superpowers:systematic-debugging'],
  ['Tạo bộ database MySQL 8 để nhập bảng', 'ecc:mysql-patterns'],
  ['Bỏ thêm form đánh giá PDP lên hệ thống', 'human-resources:performance-review'],
  ['Hãy dựng nhạc trên các bài hát này để không vi phạm bản quyền', 'media-use'],
  ['Viết một bài blog về trà chiều', 'content-research-writer'],
];
for (const [t, want] of CASES) check(`${want} ← ${t.slice(0, 58)}`, top(t) === want, all(t).join(', ') || '(none)');

console.log('choice: a refused task is not the task');
for (const t of ['Không cần đăng quảng cáo gì đâu.', 'Đừng đăng quảng cáo', 'khỏi làm slide nhé bạn ơi', 'Thôi không cần viết test đâu', 'khong can dang quang cao gi dau', "Don't write any tests", 'No need to make slides for this', 'đừng dùng skill hallmark'])
  check('silent: ' + JSON.stringify(t), all(t).length === 0, all(t).join(', '));
check('the rest of the sentence still counts', top('Không cần quảng cáo, làm slide báo cáo tháng cho tôi') === 'presentation:presentation', all('Không cần quảng cáo, làm slide báo cáo tháng cho tôi').join());
check('"không cần X mà làm Y" is Y', top('Không cần quảng cáo mà làm slide báo cáo tháng') === 'presentation:presentation', all('Không cần quảng cáo mà làm slide báo cáo tháng').join());
check('refusal after the task', !all('Làm slide báo cáo tháng, không cần quảng cáo').includes('marketing:campaign-plan') && top('Làm slide báo cáo tháng, không cần quảng cáo') === 'presentation:presentation');
check('"đừng để lỗi…" is still about the bug', top('Đừng để lỗi này xảy ra nữa, tìm nguyên nhân giúp tôi') === top('Lỗi này xảy ra hoài, tìm nguyên nhân giúp tôi') && top('Đừng để lỗi này xảy ra nữa') !== '', all('Đừng để lỗi này xảy ra nữa').join());
check('"đừng quên viết test" still wants tests', all('Đừng quên viết test cho hàm này').join() === all('Nhớ viết test cho hàm này').join() && all('Đừng quên viết test cho hàm này').length > 0);
check('a feature described with "không cần" is untouched', all('Làm slide mà người xem không cần đăng nhập').join() === all('Làm slide mà người xem khỏi phải đăng nhập').join());

console.log('choice: words that look alike');
check('"dịch vụ" is not "dịch"', !all('Liệt kê các dịch vụ của khách sạn cho khách').includes('searchfit-seo:translate-content'));
check('"dịch" is translate', all('Dịch tài liệu này sang tiếng Anh').includes('searchfit-seo:translate-content'));
check('"bài đang làm" is not "bài đăng"', !all('mở lại bài đang làm dở hôm nọ cho tôi').includes('small-business:social-content-engine'));

console.log('choice: long tail through names');
check('Laravel → ecc:laravel-*', /^ecc:laravel-/.test(all('Laravel routing chạy chưa đúng ý tôi, chỉnh lại Eloquent').find((x) => /laravel/.test(x)) || ''), all('Laravel routing chạy chưa đúng ý tôi, chỉnh lại Eloquent').join());
check('Cloudinary → cloudinary:*', top('Đổi kích thước ảnh trên Cloudinary sang 800px') === 'cloudinary:cloudinary-transformations', all('Đổi kích thước ảnh trên Cloudinary sang 800px').join());

console.log('choice: availability, limits, preferences');
const without = (...x) => SK.filter((s) => !x.includes(s.id));
check('missing first choice → next one', S.pick('làm slide cho sếp', { skills: without('presentation:presentation') }).picks[0].id === 'anthropic-skills:pptx');
check('session list filters the index', S.pick('làm slide cho sếp', { skills: SK, available: new Set(['anthropic-skills:pptx']) }).picks.map((p) => p.id).join() === 'anthropic-skills:pptx');
check('nothing installed → silent', S.pick('làm slide cho sếp', { skills: [], available: new Set(['x']) }).picks.length === 0);
check('exclude is honoured', !all('làm slide cho sếp', { exclude: ['presentation:*'] }).includes('presentation:presentation'));
const many = all('Nghiên cứu đối thủ, làm slide, file Excel, biểu đồ, video ngắn và bài đăng LinkedIn rồi deploy lên Netlify');
check('at most 3, all different', many.length <= 3 && new Set(many).size === many.length, many.join());
check('max is honoured', all('làm slide và file excel', { max: 1 }).length === 1);
check('a typed-only skill is never suggested', !all('ask zsl giúp tôi ask-zsl việc này').includes('zsl:ask-zsl'));
check('"đừng hỏi lại" → a plan instead of a Q&A skill', top('Xây dựng app quản lý kho cho nhà hàng, tự quyết đừng hỏi lại') === 'superpowers:writing-plans');
const huge = 'Làm slide cho sếp. ' + 'số liệu tháng này rất dài dòng. '.repeat(20000);
const t0 = Date.now(); const hugeTop = top(huge);
check('a 600k-character prompt stays fast', hugeTop === 'presentation:presentation' && Date.now() - t0 < 500, (Date.now() - t0) + ' ms');

console.log('choice: PromptGate template text is not a task');
const C = require(path.join(ROOT, 'tray/lib/compose.js'));
const packs = require(path.join(ROOT, 'scripts/lib/packs.js')).load();
const boiler = [];
for (const l of ['vi', 'en']) {
  boiler.push(...Object.values(C.CONSTRAINTS[l]), ...C.DEEP[l].task, ...C.DEEP[l].question);
  for (const d of Object.values(packs.types)) for (const k of ['output', 'done']) if (d.defaults && d.defaults[k] && d.defaults[k][l]) boiler.push(d.defaults[k][l]);
}
const noisy = boiler.filter((b) => all('Mục tiêu: chỗ hôm trước nhé bạn\nĐầu ra: ' + b).length);
check(`${boiler.length} template lines route nowhere`, noisy.length === 0, noisy.slice(0, 3).join(' | '));
check('goal still routes inside a full template', top(C.compose('Làm slide cho sếp về doanh thu', { pack: packs }).versions[2].text) === 'presentation:presentation');

console.log('choice: your own task families (promptgate/skill-intents.json)');
const MINE = [...SK, { id: 'my-brand:ops', plugin: 'my-brand', desc: 'Run the shop' }, { id: 'my-video', plugin: '', desc: 'Make videos my way' }];
const mineTop = (t) => { const x = S.pick(t, { skills: MINE }).picks[0]; return x ? x.id : ''; };
const shop = 'Đăng bài tuần này lên cửa hàng Acme';
check('without the file the family does not exist', mineTop(shop) !== 'my-brand:ops');
const mineFile = put('promptgate/skill-intents.json', '\uFEFF' + JSON.stringify({ intents: [
  { id: 'shop', vi: 'vận hành cửa hàng', en: 'shop operations', p: 3, need: 'acme', strong: 'đăng|tuần này', use: ['my-brand:ops'] },
  { id: 'video', use: ['my-video', 'hyperframes'] },
  { id: 'broken', strong: '(', use: ['my-video'] },
  { id: 'no-use', strong: 'zzz' },
] }));
check('a family you add is routed', mineTop(shop) === 'my-brand:ops', mineTop(shop));
check('an override keeps the rest of the built-in family', mineTop('Làm video ngắn giới thiệu spa') === 'my-video', mineTop('Làm video ngắn giới thiệu spa'));
check('a bad entry is skipped, the rest still route', mineTop('làm slide cho sếp') === 'presentation:presentation');
check('the families in use are listed', S.intents().some((i) => i.id === 'shop') && !S.intents().some((i) => i.id === 'broken' || i.id === 'no-use'));
fs.writeFileSync(mineFile, '{ not json');
check('unreadable file → built-in families only', mineTop('Làm video ngắn giới thiệu spa') === 'hyperframes', mineTop('Làm video ngắn giới thiệu spa'));
fs.rmSync(mineFile);
check('removing the file restores the built-ins', S.intents().length === INTENTS.length);

// ---------------------------------------------------------------- texts
console.log('texts');
const res = pick('Làm slide thuyết trình rồi xuất file Excel');
const vi = S.lineFor(res, 'vi'), en = S.lineFor(res, 'en');
check('user line names the skill and why', /^Skill: presentation:presentation \(làm slide\)/.test(vi) && /nếu cần: /.test(vi), vi);
check('English line', /^Skill: presentation:presentation \(slides\)/.test(en) && /if needed: /.test(en), en);
const ctx = S.contextFor(res, { total: 1016 });
check('context tells Claude to load it first', /Skill tool/.test(ctx) && ctx.includes('presentation:presentation') && ctx.includes('1016') && !/undefined|null/.test(ctx));
check('context stays short', ctx.length < 1500, String(ctx.length));
check('echo carries the line', S.contextFor(res, { total: 9, echo: vi }).includes('> ' + vi));
const pl = S.promptLine(res, 'vi');
check('tray line is read back as named', pick('Mục tiêu: việc này\n' + pl).action === 'named' && all('Mục tiêu: việc này\n' + pl).join() === res.picks.map((p) => p.id).join(), pl);
check('no picks → no text', S.lineFor({ picks: [] }, 'vi') === '' && S.contextFor({ picks: [] }, {}) === '' && S.promptLine({ picks: [] }, 'vi') === '');
const badIntent = INTENTS.filter((i) => !i.id || !i.vi || !i.en || !i.strong || !i.use.length);
check('every intent is complete', badIntent.length === 0 && new Set(INTENTS.map((i) => i.id)).size === INTENTS.length, badIntent.map((i) => i.id).join());

// ---------------------------------------------------------------- hook
console.log('hook end to end');
const HOME = path.join(TMP, 'promptgate');
fs.mkdirSync(HOME, { recursive: true });
fs.writeFileSync(path.join(HOME, 'skills-index.json'), JSON.stringify({ v: S.VERSION, builtAt: new Date().toISOString(), skills: SK }));
const hook = (input, env) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/skill-hook.js')], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', env: Object.assign({}, process.env, env), timeout: 20000 });
  let j = null; try { j = JSON.parse(r.stdout); } catch (_) {}
  return { code: r.status, j, raw: r.stdout, err: r.stderr };
};
const ctxOf = (h) => (h.j && h.j.hookSpecificOutput && h.j.hookSpecificOutput.additionalContext) || '';
let h = hook({ prompt: 'Làm slide mật khẩu-bí-mật cho sếp', session_id: 's1', cwd: TMP });
check('suggests through additionalContext', h.code === 0 && ctxOf(h).includes('presentation:presentation') && h.j.hookSpecificOutput.hookEventName === 'UserPromptSubmit', h.raw + h.err);
check('shows the line to the user', /^Skill: presentation/.test(h.j.systemMessage || ''));
check('no echo outside the desktop app; echo inside it', !ctxOf(h).includes('> Skill:') && ctxOf(hook({ prompt: 'Làm slide cho sếp nhé', session_id: 's1' }, { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' })).includes('> Skill:'));
check('log has the pick and never the prompt', /presentation:presentation/.test(fs.readFileSync(path.join(HOME, 'skills-log.jsonl'), 'utf8')) && !/bí-mật/.test(fs.readFileSync(path.join(HOME, 'skills-log.jsonl'), 'utf8')));
check('PromptGate score log and state are untouched', !fs.existsSync(path.join(HOME, 'log.jsonl')) && !fs.existsSync(path.join(HOME, 'state.json')));
check('silent prompt → {}', JSON.stringify(hook({ prompt: 'ok làm đi' }).j) === '{}');
check('broken input → {}', JSON.stringify(hook('not json').j) === '{}' && JSON.stringify(hook('').j) === '{}');
check('subagent prompt → {}', JSON.stringify(hook({ prompt: 'Làm slide cho sếp', agent_id: 'a' }).j) === '{}');
h = hook({ prompt: 'Làm slide cho sếp nhé', transcript_path: put('only.jsonl', JSON.stringify({ type: 'attachment', attachment: { type: 'skill_listing', names: ['anthropic-skills:pptx'] } }) + '\n') });
check('session list decides what is available', ctxOf(h).includes('anthropic-skills:pptx') && !ctxOf(h).includes('presentation:presentation'));
check('another program calling claude -p gets nothing', JSON.stringify(hook({ prompt: 'Làm slide cho sếp nhé' }, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }).j) === '{}' && JSON.stringify(hook({ prompt: 'Làm slide cho sếp nhé' }, { CLAUDE_CODE_ENTRYPOINT: 'sdk-py' }).j) === '{}');
check('a program started from inside a desktop session gets nothing either', JSON.stringify(hook({ prompt: 'Làm slide cho sếp nhé' }, { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', CLAUDE_CODE_SESSION_ATTENDED: '0' }).j) === '{}' && ctxOf(hook({ prompt: 'Làm slide cho sếp nhé' }, { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', CLAUDE_CODE_SESSION_ATTENDED: '1' })).includes('presentation:presentation'));
check('terminal and desktop app still get it', ['cli', 'claude-desktop'].every((e) => ctxOf(hook({ prompt: 'Làm slide cho sếp nhé' }, { CLAUDE_CODE_ENTRYPOINT: e })).includes('presentation:presentation')));
fs.writeFileSync(path.join(HOME, 'config.json'), JSON.stringify({ skills: { headless: true } }));
check('skills.headless turns it on for them', ctxOf(hook({ prompt: 'Làm slide cho sếp nhé' }, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' })).includes('presentation:presentation'));
fs.writeFileSync(path.join(HOME, 'config.json'), JSON.stringify({ skills: { enabled: false } }));
check('skills off → {}', JSON.stringify(hook({ prompt: 'Làm slide cho sếp' }).j) === '{}');
fs.writeFileSync(path.join(HOME, 'config.json'), JSON.stringify({ mode: 'off' }));
check('PromptGate off → {}', JSON.stringify(hook({ prompt: 'Làm slide cho sếp' }).j) === '{}');
fs.writeFileSync(path.join(HOME, 'config.json'), JSON.stringify({ skills: { exclude: 'presentation:*' } }));
check('exclude written as one string works like a list', ctxOf(hook({ prompt: 'Làm slide cho sếp nhé' })).includes('anthropic-skills:pptx') && !ctxOf(hook({ prompt: 'Làm slide cho sếp nhé' })).includes('presentation:presentation'));
fs.unlinkSync(path.join(HOME, 'config.json'));
fs.writeFileSync(path.join(HOME, 'skills-index.json'), '{broken');
h = hook({ prompt: 'Làm slide cho sếp', transcript_path: path.join(TMP, 'only.jsonl') });
check('broken index → still answers from the session list', ctxOf(h).includes('anthropic-skills:pptx'), h.raw + h.err);
let rebuilt = null;
for (let i = 0; i < 60 && !rebuilt; i++) { const x = S.loadIndex(); if (x && x.skills.some((s) => s.id === 'my-clip')) rebuilt = x; else spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},200)']); }
check('and the index is rebuilt in the background', !!rebuilt);

// ---------------------------------------------------------------- tray
console.log('tray: Ctrl+Alt+P puts the skill into A/B/C');
fs.writeFileSync(path.join(HOME, 'skills-index.json'), JSON.stringify({ v: S.VERSION, builtAt: new Date().toISOString(), skills: SK }));
const tray = (text, source) => {
  const req = path.join(TMP, 'req.json'), out = path.join(TMP, 'out.json');
  fs.writeFileSync(req, JSON.stringify({ text, source, origin: 'selection', noLog: true }));
  spawnSync(process.execPath, [path.join(ROOT, 'tray/core.js'), '--req', req, '--out', out], { encoding: 'utf8', env: process.env, timeout: 20000 });
  return JSON.parse(fs.readFileSync(out, 'utf8'));
};
const count = (s) => (s.match(/^Skill: /gm) || []).length;
let r = tray('Làm slide thuyết trình cho chủ đầu tư', 'Claude');
check('one skill line in every version', r.ok && r.versions.every((v) => count(v.text) === 1 && v.text.includes('`presentation:presentation`')), JSON.stringify(r.versions));
check('popup line shows it', /Skill: presentation:presentation/.test(r.routeText));
check('scoring a version again keeps one line', tray(r.versions[1].text, 'Claude').versions.every((v) => count(v.text) === 1));
r = tray('Làm slide thuyết trình cho chủ đầu tư', 'ChatGPT - Google Chrome');
check('text from a browser is left alone', r.versions.every((v) => count(v.text) === 0) && !/Skill: /.test(r.routeText));
r = tray('Mở lại chỗ hôm trước cho tôi xem', 'Claude');
check('nothing to suggest → versions unchanged', r.versions.every((v) => count(v.text) === 0));

// ---------------------------------------------------------------- install
console.log('install / uninstall');
const cli = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'scripts/pg-cli.js'), 'skills', ...a], { encoding: 'utf8', env: process.env, timeout: 30000 });
const settings = () => JSON.parse(fs.readFileSync(path.join(TMP, 'settings.json'), 'utf8'));
fs.writeFileSync(path.join(TMP, 'settings.json'), JSON.stringify({ theme: 'auto', hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'echo mine' }] }], Stop: [{ hooks: [] }] } }));
let c = cli('install');
const cmds = () => (settings().hooks && settings().hooks.UserPromptSubmit || []).flatMap((g) => g.hooks.map((x) => x.command));
check('install adds one hook and keeps the rest', c.status === 0 && cmds().length === 2 && cmds()[0] === 'echo mine' && settings().theme === 'auto' && Array.isArray(settings().hooks.Stop), c.stdout + c.stderr);
check('a backup of settings.json exists', fs.readdirSync(path.join(HOME, 'backups')).some((f) => /^settings-/.test(f)));
cli('install');
check('install twice → still one', cmds().filter((x) => /skill-hook/.test(x)).length === 1);
const installed = cmds().find((x) => /skill-hook/.test(x));
const viaShell = spawnSync(installed, { shell: process.platform === 'win32' ? 'bash' : true, input: JSON.stringify({ prompt: 'Làm slide cho sếp nhé' }), encoding: 'utf8', env: process.env, timeout: 20000 });
check('the installed command really runs in a shell', /presentation:presentation/.test(viaShell.stdout || ''), (viaShell.stdout || '') + (viaShell.stderr || ''));
c = cli('uninstall');
check('uninstall removes only ours', c.status === 0 && cmds().join() === 'echo mine' && settings().theme === 'auto');
fs.writeFileSync(path.join(TMP, 'settings.json'), '{ not json');
c = cli('install');
check('unreadable settings.json is left exactly as it was', c.status !== 0 && fs.readFileSync(path.join(TMP, 'settings.json'), 'utf8') === '{ not json');
c = cli('làm', 'slide', 'cho', 'sếp');
check('CLI explains a prompt', /presentation:presentation/.test(c.stdout), c.stdout + c.stderr);
c = cli('catalog', path.join(TMP, 'cat.md'));
const cat = fs.existsSync(path.join(TMP, 'cat.md')) ? fs.readFileSync(path.join(TMP, 'cat.md'), 'utf8') : '';
check('catalogue lists plugins and skills', /presentation:presentation/.test(cat) && /\| .*ecc.* \|/.test(cat));

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
