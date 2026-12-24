#!/usr/bin/env node
'use strict';
// Skill router commands, reached through `node scripts/pg-cli.js skills …`:
//   "<prompt>"            which skill fits this prompt          on | off | status
//   index                 rescan the machine now                catalog [file.md]   write the full catalogue
//   install | uninstall   add/remove the hook in ~/.claude/settings.json (a backup is kept)
const fs = require('fs');
const path = require('path');
const S = require('./lib/skills');
const cfgm = require('./lib/config');

const HOOK = path.join(__dirname, 'skill-hook.js').replace(/\\/g, '/');
const MARK = 'skill-hook.js';
const settingsFile = () => path.join(S.configDir(), 'settings.json');

// One reason per plugin, in Vietnamese, for the catalogue. Plugins not listed show their skill names only.
const PLUGINS = {
  '': 'Skill cá nhân và skill có sẵn trong Claude Code', 'anthropic-skills': 'Word, Excel, PowerPoint, PDF, nghiên cứu sâu, tạo skill', ecc: 'Lập trình nhiều ngôn ngữ, quy trình code, nghiên cứu, vận hành', superpowers: 'Quy trình làm phần mềm: lên ý tưởng, kế hoạch, test trước, tìm lỗi',
  'beads-superpowers': 'Bản superpowers dùng trình theo dõi việc bd (trùng chức năng)', zsl: 'Quy trình code gọn: PRD, issue, review, commit', wizard: 'Tự tạo quy trình lặp lại (spell)',
  'small-business': 'Vận hành kinh doanh nhỏ: marketing, tuyển dụng, dòng tiền, hộp thư', sales: 'Bán hàng, chăm sóc khách, dự báo', zoominfo: 'Dữ liệu công ty và người liên hệ (cần tài khoản ZoomInfo)', 'zoom-plugin': 'Lập trình tích hợp Zoom', 'brightdata-plugin': 'Lấy dữ liệu web (cần tài khoản Bright Data)', apify: 'Lấy dữ liệu web bằng Apify',
  daloopa: 'Phân tích cổ phiếu Mỹ (cần tài khoản Daloopa)', 'sp-global': 'Hồ sơ công ty S&P', planetscale: 'Cơ sở dữ liệu PlanetScale', 'searchfit-seo': 'SEO, từ khoá, dịch nội dung web', 'research-superpowers': 'Nghiên cứu học thuật, tổng quan tài liệu', figma: 'Thiết kế và đọc Figma', remotion: 'Dựng video bằng React', 'fastly-agent-toolkit': 'CDN Fastly',
  engineering: 'Tìm lỗi, deploy, tài liệu kỹ thuật, thiết kế hệ thống', data: 'SQL, dashboard, thống kê', 'product-management': 'Đặc tả, lộ trình, so sánh đối thủ', promptgate: 'Chấm và viết lại prompt, chọn model', legal: 'Soát hợp đồng, NDA, tuân thủ', operations: 'SOP, rủi ro, nhà cung cấp, báo cáo', 'human-resources': 'Tuyển dụng, phỏng vấn, đánh giá, lương thưởng',
  'design-superpowers': 'Hệ thống thiết kế', marketing: 'Chiến dịch, nội dung, chuỗi email', finance: 'Chênh lệch ngân sách, báo cáo tài chính, đối chiếu', 'ux-superpowers': 'Nghiên cứu người dùng', 'product-tracking-skills': 'Đo lường hành vi người dùng trong app', design: 'Phê bình thiết kế, chữ giao diện', 'pdf-viewer': 'Xem, điền, ký PDF', 'brand-voice': 'Giọng thương hiệu',
  'customer-support': 'Trả lời khách, bài trợ giúp', 'enterprise-search': 'Tìm trong nhiều nguồn công ty', productivity: 'Quản lý việc và ghi nhớ', pumpgtm: 'Tìm người mua, viết tin chào', apollo: 'Tìm khách hàng qua Apollo', cloudinary: 'Xử lý ảnh trên Cloudinary', 'cowork-plugin-management': 'Tạo plugin Cowork', 'image-to-code': 'Dựng web từ ảnh mẫu', 'long-task-state': 'Việc dài nhiều bước, có điểm dừng',
  postiz: 'Hẹn giờ đăng hơn 28 kênh', 'vn100-trading-system': 'Quét chứng khoán VN100', 'voice-dna-creator': 'Phân tích giọng văn riêng', humanizer: 'Làm văn bản bớt giống AI', 'rancher-data-opportunity': 'Ước giá trị dữ liệu công ty', 'smart-explore': 'Đọc mã nguồn tiết kiệm token', 'design-taste-frontend': 'Giao diện web không giống mẫu AI', 'nhat-ky-phien-lam-viec': 'Tìm lại việc và phiên cũ',
  typesafe: 'Lập trình với mô hình Jev',
};

function fresh(cwd) { const i = S.loadIndex(); return S.isStale(i) ? S.buildIndex({ cwd: cwd || process.cwd() }) : i; }

function explain(text) {
  const sc = S.skillsConfig(cfgm.loadConfig(process.cwd()));
  const res = S.pick(text, { skills: fresh().skills, max: sc.max, exclude: sc.exclude });
  const lang = require('./lib/engine').detectLang(text);
  if (!res.picks.length) return console.log(lang === 'vi' ? 'Prompt này không cần skill nào.' : 'No skill needed for this prompt.');
  console.log(S.lineFor(res, lang));
  for (const p of res.picks) if (p.desc) console.log(`  ${p.id}: ${p.desc.slice(0, 160)}`);
}

function setEnabled(on) {
  const own = cfgm.readJson(cfgm.FILES.config, {});
  cfgm.saveConfig({ skills: Object.assign({}, own.skills, { enabled: on }) });
  console.log(`PromptGate skills → ${on ? 'on' : 'off'}. Takes effect on your next prompt.`);
}

function readSettings() {
  if (!fs.existsSync(settingsFile())) return {};
  const s = JSON.parse(fs.readFileSync(settingsFile(), 'utf8').replace(/^\uFEFF/, ''));   // throws on bad JSON: never overwrite it
  if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error('settings.json is not an object');
  return s;
}
const isOurs = (h) => !!h && typeof h.command === 'string' && h.command.includes(MARK);
const isInstalled = (s) => ((s.hooks || {}).UserPromptSubmit || []).some((g) => (g.hooks || []).some(isOurs));

function writeSettings(s) {
  const dir = path.join(S.homeDir(), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const bak = path.join(dir, `settings-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  if (fs.existsSync(settingsFile())) fs.copyFileSync(settingsFile(), bak);
  const tmp = settingsFile() + '.pg.tmp';
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n');
  fs.renameSync(tmp, settingsFile());
  return bak;
}
function without(s) {
  const groups = ((s.hooks || {}).UserPromptSubmit || []).map((g) => (Array.isArray(g.hooks) && g.hooks.some(isOurs) ? Object.assign({}, g, { hooks: g.hooks.filter((h) => !isOurs(h)) }) : g)).filter((g) => !Array.isArray(g.hooks) || g.hooks.length);
  const hooks = Object.assign({}, s.hooks, { UserPromptSubmit: groups });
  if (!groups.length) delete hooks.UserPromptSubmit;
  return Object.assign({}, s, { hooks });
}
function install() {
  const s = without(readSettings());
  // try/catch: if this folder is moved or the drive is missing, prompts still go through silently.
  const command = `node -e "try{require('${HOOK.replace(/'/g, "\\'")}')}catch(_){}"`;
  const groups = (s.hooks.UserPromptSubmit || []).concat({ hooks: [{ type: 'command', command, timeout: 15 }] });
  const bak = writeSettings(Object.assign({}, s, { hooks: Object.assign({}, s.hooks, { UserPromptSubmit: groups }) }));
  console.log(`Installed in ${settingsFile()}\nBackup: ${bak}\nUndo: node scripts/pg-cli.js skills uninstall`);
}
function uninstall() {
  const s = readSettings();
  if (!isInstalled(s)) return console.log('The skill hook is not installed.');
  console.log(`Removed. Backup: ${writeSettings(without(s))}`);
}

function status() {
  const i = S.loadIndex();
  const sc = S.skillsConfig(cfgm.loadConfig(process.cwd()));
  let hook = 'no'; try { hook = isInstalled(readSettings()) ? 'yes' : 'no'; } catch (e) { hook = 'settings.json unreadable'; }
  let used = []; try { used = fs.readFileSync(path.join(S.homeDir(), 'skills-log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch (_) {}
  console.log(`skills: ${sc.enabled ? 'on' : 'off'} · hook installed: ${hook} · max ${sc.max} · echo ${sc.echo}${sc.exclude.length ? ' · excluded ' + sc.exclude.join(', ') : ''}\nindex: ${i ? `${i.skills.length} skills, ${new Set(i.skills.map((s) => s.plugin)).size - 1} plugins, ${i.builtAt}` : 'not built'}\ntask families: ${S.intents().length} · suggestions so far: ${used.length}`);
}

function catalog(file) {
  const skills = fresh().skills;
  const cell = (s) => String(s).replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
  const have = new Set([...skills.filter((s) => !s.userOnly).map((s) => s.id), ...S.BUILTIN]);
  const groups = new Map();
  for (const s of skills) { if (!groups.has(s.plugin)) groups.set(s.plugin, []); groups.get(s.plugin).push(s); }
  const sorted = [...groups].sort((a, b) => b[1].length - a[1].length);
  const out = [`# Danh mục skill và plugin trên máy`, '', `Tạo tự động ${new Date().toISOString().slice(0, 10)}: ${skills.length} skill và lệnh, ${sorted.filter(([p]) => p).length} plugin. Tạo lại: \`node scripts/pg-cli.js skills catalog\`.`, '',
    '## 1. Việc nào dùng skill nào', '', '| Việc | Skill được chọn | Dự phòng, bổ sung |', '|---|---|---|'];
  for (const it of S.intents()) { const u = it.use.filter((x) => have.has(x)); if (u.length) out.push(`| ${it.vi} | \`${u[0]}\` | ${[...new Set([...u.slice(1), ...(it.more || []).filter((x) => have.has(x))])].map((x) => '`' + x + '`').join(', ') || '-'} |`); }
  out.push('', '## 2. Plugin', '', '| Plugin | Số skill | Dùng cho |', '|---|---|---|');
  for (const [p, l] of sorted) out.push(`| ${p || '(không thuộc plugin)'} | ${l.length} | ${PLUGINS[p] || cell(l.slice(0, 5).map((s) => s.id.split(':').pop()).join(', '))} |`);
  out.push('', '## 3. Toàn bộ skill', '');
  for (const [p, l] of sorted) { out.push(`### ${p || '(không thuộc plugin)'}`, '', '| Skill | Mô tả gốc |', '|---|---|'); for (const s of l.sort((a, b) => a.id.localeCompare(b.id))) out.push(`| \`${s.id}\`${s.userOnly ? ' (chỉ bạn gõ)' : ''} | ${cell(s.desc).slice(0, 200) || '-'} |`); out.push(''); }
  const dest = path.resolve(file || path.join(__dirname, '..', 'dist', 'DANH-MUC-SKILL.md'));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, out.join('\n'));
  console.log(`${skills.length} skills → ${dest}`);
}

function main(args) {
  const [cmd, ...rest] = args;
  switch (cmd) {
    case 'on': case 'off': return setEnabled(cmd === 'on');
    case undefined: case 'status': return status();
    case 'install': return install();
    case 'uninstall': return uninstall();
    case 'catalog': return catalog(rest[0]);
    case 'index': {
      const k = rest.indexOf('--cwd');
      const i = S.buildIndex({ cwd: (k >= 0 && rest[k + 1]) || process.cwd() });
      try { fs.unlinkSync(path.join(S.homeDir(), 'skills-index.lock')); } catch (_) {}
      return rest.includes('--quiet') ? undefined : console.log(`${i.skills.length} skills indexed.`);
    }
    default: return explain(args.join(' '));
  }
}
function run(args) { try { main(args); } catch (e) { console.error('PromptGate skills: ' + e.message); process.exitCode = 1; } }

module.exports = run;
if (require.main === module) run(process.argv.slice(2));
