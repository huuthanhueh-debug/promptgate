/* End-to-end check of VoiceDesk on one machine.

   A real browser window plays the PC (on the X display), the real host captures and controls it, and a
   second browser, emulating a phone with a touch screen, drives it through the phone app.

   Run:   xvfb-run -a -s "-screen 0 1280x720x24" node e2e/run.js
   Needs: Playwright with Chromium, and the Python packages from requirements.txt.
   Set VOICEDESK_PYTHON to the Python interpreter to use (default: python3).                              */
'use strict';

const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HERE = __dirname;
const OUT = path.join(HERE, 'out');
const PY = process.env.VOICEDESK_PYTHON || 'python3';
const PORT = Number(process.env.VD_E2E_PORT || 8791);
const BASE = `http://127.0.0.1:${PORT}`;
const UA = 'Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
const COVER = { width: 412, height: 915 };        // folded, held upright
const UNFOLDED = { width: 768, height: 840 };     // opened, near-square
const SIDEWAYS = { width: 915, height: 412 };     // folded, held sideways

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol) => Math.abs(a - b) <= tol;

// The phone has no real microphone here: this stands in for Chrome's speech recogniser and "hears"
// whatever the test queued in window.__say.
const FAKE_SPEECH = `
  window.__say = [];
  window.SpeechRecognition = window.webkitSpeechRecognition = class {
    start() {
      setTimeout(() => {
        this.onstart && this.onstart();
        const text = window.__say.shift() || '';
        setTimeout(() => {
          if (text && this.onresult) this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
          this.onend && this.onend();
        }, 200);
      }, 20);
    }
    stop() { this.onend && this.onend(); }
  };`;

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'voicedesk-e2e-'));
  const home = path.join(tmp, 'home');
  let host, desk, browser;

  try {
    // ---- the "PC": a real window on the display ---------------------------------------------------
    desk = await chromium.launchPersistentContext(path.join(tmp, 'desk'), {
      headless: false, viewport: null, locale: 'vi-VN',
      args: ['--lang=vi-VN', '--disable-features=Translate,TranslateUI', '--kiosk', '--window-position=0,0', '--window-size=1280,720', '--no-first-run', '--force-device-scale-factor=1'],
    });
    const pc = desk.pages()[0] || await desk.newPage();
    await pc.goto(`file://${path.join(HERE, 'desk.html')}`);
    await pc.bringToFront();
    const screen = await pc.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    const centre = (sel) => pc.evaluate((s) => {
      const r = document.querySelector(s).getBoundingClientRect();
      return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];
    }, sel);
    const at = { subject: await centre('#subject'), body: await centre('#body'), send: await centre('#send'), list: await centre('#list') };
    const pcLog = () => pc.evaluate(() => window.__log);
    const pcValue = (sel) => pc.evaluate((s) => document.querySelector(s).value, sel);
    const pcStatus = () => pc.evaluate(() => document.getElementById('status').textContent);
    const waitLog = (type, from) => pc.waitForFunction(([t, n]) => window.__log.slice(n).some((e) => e.type === t), [type, from], { timeout: 8000 })
      .then(async () => (await pcLog()).slice(from).filter((e) => e.type === type).pop());

    // ---- the host ---------------------------------------------------------------------------------
    const startHost = (extra = {}) => new Promise((resolve, reject) => {
      const proc = spawn(PY, [path.join(HERE, 'host.py')], {
        env: { ...process.env, VOICEDESK_HOME: home, VD_E2E_PORT: String(PORT), VD_E2E_TARGETS: JSON.stringify(at), PYTHONUNBUFFERED: '1', ...extra },
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      let buf = '';
      proc.stdout.on('data', (d) => { buf += d; const m = /READY \d+ (\S+)/.exec(buf); if (m) resolve({ proc, token: m[1] }); });
      proc.on('exit', (code) => reject(new Error(`host exited early with code ${code}`)));
      setTimeout(() => reject(new Error('host did not start within 30 s')), 30000);
    });
    const stopHost = (proc) => new Promise((resolve) => { proc.once('exit', resolve); proc.kill('SIGINT'); });
    let token;
    ({ proc: host, token } = await startHost());

    // ---- the phone --------------------------------------------------------------------------------
    browser = await chromium.launch();
    async function phone(viewport) {
      const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, hasTouch: true, isMobile: true, locale: 'vi-VN', userAgent: UA });
      await ctx.addInitScript(FAKE_SPEECH);
      const page = await ctx.newPage();
      page.on('pageerror', (e) => check('Không có lỗi JavaScript trên điện thoại', false, e.message));
      return page;
    }
    const live = (page) => page.waitForFunction(() => document.getElementById('app').dataset.state === 'live'
      && document.getElementById('screen').width > 100, null, { timeout: 15000 });

    const page = await phone(COVER);
    await page.goto(`${BASE}/#k=${token}`);
    await live(page);
    check('Ghép nối bằng link có mã, điện thoại vào thẳng màn hình trực tiếp', true);
    check('Mã bí mật bị xóa khỏi thanh địa chỉ sau khi ghép', (await page.evaluate(() => location.hash)) === '');

    const cdp = await page.context().newCDPSession(page);
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, id) => ({ x: p[0], y: p[1], id })) });
    /** Where a PC pixel shows up on the phone's glass. */
    const onPhone = async ([x, y]) => {
      const r = await page.evaluate(() => { const b = document.getElementById('screen').getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; });
      return [r[0] + (x / (screen.w - 1)) * r[2], r[1] + (y / (screen.h - 1)) * r[3]];
    };
    const tapPc = async (pt) => { const p = await onPhone(pt); await page.touchscreen.tap(p[0], p[1]); };
    /** Press the mic on a phone and let the stand-in recogniser hear `text`. */
    const sayOn = async (pg, text, mic = '#btn-mic') => {
      await pg.evaluate((t) => window.__say.push(t), text);
      await pg.locator(mic).tap();
      await pg.waitForFunction(() => window.__say.length === 0, null, { timeout: 5000 });
    };
    const say = (text) => sayOn(page, text);
    /** Chromium ignores a tap that lands within a moment of a multi-finger gesture ending. */
    const liftFingers = async () => { await touch('touchEnd', []); await sleep(450); };
    const listScroll = async () => {
      let last = -1, now = await pc.evaluate(() => document.getElementById('list').scrollTop);
      while (now !== last) { last = now; await sleep(250); now = await pc.evaluate(() => document.getElementById('list').scrollTop); }
      return now;
    };
    const lastLine = () => page.evaluate(() => { const l = document.querySelectorAll('#log .line'); return l.length ? l[l.length - 1].textContent : ''; });
    const waitLine = (part) => page.waitForFunction((p) => [...document.querySelectorAll('#log .line')].some((l) => l.textContent.includes(p)), part, { timeout: 10000 });

    // ---- 1. the picture ---------------------------------------------------------------------------
    await sleep(600);
    const px = await page.evaluate(([x, y, w, h]) => {
      const c = document.getElementById('screen');
      return [...c.getContext('2d').getImageData(Math.round(x / w * c.width), Math.round(y / h * c.height), 1, 1).data].slice(0, 3);
    }, [700, 66, screen.w, screen.h]);
    check('Khung hình máy tính hiện đúng trên điện thoại', near(px[0], 0x0f, 40) && near(px[1], 0x6c, 40) && near(px[2], 0xbd, 40),
      `điểm ảnh thanh tiêu đề rgb(${px}) so với rgb(15,108,189)`);
    await page.screenshot({ path: path.join(OUT, '01-man-ngoai.png') });

    // ---- 2. touch -> mouse ------------------------------------------------------------------------
    let n = (await pcLog()).length;
    await tapPc(at.subject);
    let ev = await waitLog('click', n);
    check('Chạm một lần = nhấp chuột đúng tọa độ', ev.target === 'subject' && near(ev.cx, at.subject[0], 3) && near(ev.cy, at.subject[1], 3),
      `gửi (${at.subject}), máy nhận (${ev.cx},${ev.cy}) trên ô ${ev.target}`);

    // ---- 3. keyboard sheet ------------------------------------------------------------------------
    await page.locator('#btn-keys').tap();
    await page.fill('#keys-text', 'Báo cáo tuần 48');
    await page.locator('#keys-type').tap();
    await pc.waitForFunction(() => document.getElementById('subject').value.length >= 15, null, { timeout: 8000 }).catch(() => {});
    check('Gõ chữ tiếng Việt có dấu từ bàn phím ảo', (await pcValue('#subject')) === 'Báo cáo tuần 48', `ô Tiêu đề: “${await pcValue('#subject')}”`);
    await page.locator('#keys [data-k="ctrl+a"]').tap();
    await page.locator('#keys [data-k="backspace"]').tap();
    await pc.waitForFunction(() => document.getElementById('subject').value === '', null, { timeout: 8000 }).catch(() => {});
    check('Phím tắt Ctrl A rồi xóa', (await pcValue('#subject')) === '', `ô Tiêu đề: “${await pcValue('#subject')}”`);
    await page.locator('#scrim').tap({ position: { x: 20, y: 20 } });

    // ---- 4. spoken instant commands ---------------------------------------------------------------
    await tapPc(at.body);
    await sleep(300);
    await say('gõ Xin chào từ điện thoại');
    await pc.waitForFunction(() => document.getElementById('body').value.length >= 24, null, { timeout: 8000 }).catch(() => {});
    check('Lệnh nói “gõ ...” gõ đúng chữ vào ô đang chọn', (await pcValue('#body')) === 'Xin chào từ điện thoại', `ô Nội dung: “${await pcValue('#body')}”`);
    await say('chọn tất cả');
    await waitLine('Đã chọn tất cả');
    await say('nhấn delete');
    await pc.waitForFunction(() => document.getElementById('body').value === '', null, { timeout: 8000 }).catch(() => {});
    check('Lệnh nói phím tắt: “chọn tất cả”, “nhấn delete”', (await pcValue('#body')) === '');

    // ---- 5. gestures ------------------------------------------------------------------------------
    n = (await pcLog()).length;
    let p = await onPhone(at.list);
    await touch('touchStart', [p]);
    await sleep(700);
    await liftFingers();
    ev = await waitLog('contextmenu', n).catch(() => null);
    check('Giữ lâu = nhấp phải', !!ev && near(ev.cx, at.list[0], 3) && near(ev.cy, at.list[1], 3));

    n = (await pcLog()).length;
    await page.touchscreen.tap(p[0], p[1]);
    await sleep(120);
    await page.touchscreen.tap(p[0] + 3, p[1] + 2);       // a finger never lands on the same spot twice
    ev = await waitLog('dblclick', n).catch(() => null);
    check('Chạm hai lần = nhấp đúp', !!ev);

    const two = (dy, spread) => [[p[0] - spread / 2, p[1] + dy], [p[0] + spread / 2, p[1] + dy]];
    await touch('touchStart', two(0, 60));
    for (let i = 1; i <= 8; i++) { await touch('touchMove', two(-10 * i, 60)); await sleep(25); }
    await liftFingers();
    await pc.waitForFunction(() => document.getElementById('list').scrollTop > 0, null, { timeout: 8000 }).catch(() => {});
    const scrolled = await listScroll();
    check('Vuốt hai ngón = cuộn', scrolled > 0, `danh sách cuộn ${scrolled}px`);

    await say('cuộn xuống 2');
    await waitLine('Đã cuộn');
    const scrolledMore = await listScroll();
    check('Lệnh nói “cuộn xuống”', scrolledMore > scrolled, `từ ${scrolled}px xuống ${scrolledMore}px`);

    const zoomOf = () => page.evaluate(() => new DOMMatrix(getComputedStyle(document.getElementById('view')).transform).a);
    await touch('touchStart', two(0, 60));
    for (let i = 1; i <= 8; i++) { await touch('touchMove', two(0, 60 + 22 * i)); await sleep(25); }
    await liftFingers();
    const zoomed = await zoomOf();
    n = (await pcLog()).length;
    await tapPc(at.list);                                  // coordinates must still be right when zoomed in
    ev = await waitLog('click', n).catch(() => null);
    check('Chụm hai ngón = phóng to, chạm vẫn đúng tọa độ', zoomed > 1.5 && !!ev && near(ev.cx, at.list[0], 2) && near(ev.cy, at.list[1], 2),
      `phóng ${zoomed.toFixed(2)} lần, gửi (${at.list}), máy nhận (${ev && ev.cx},${ev && ev.cy})`);
    await page.locator('#btn-fit').tap();
    check('Nút “Vừa khung” trả về toàn màn hình', near(await zoomOf(), 1, 0.01));
    await pc.reload();

    // ---- 6. a multi-step request through the AI loop (scripted stand-in, see host.py) --------------
    await say('Soạn thư báo cáo doanh thu tuần gửi kế toán');
    await page.waitForSelector('#confirm:not([hidden])', { timeout: 20000 });
    check('AI dừng lại hỏi trước khi gửi thư', (await pcStatus()) === 'Bản nháp' && (await pcValue('#subject')) === 'Báo cáo doanh thu tuần',
      `máy tính: “${await pcStatus()}”, tiêu đề “${await pcValue('#subject')}”`);
    // The scripted stand-in answers instantly, so the question can reach the phone before the PC's
    // browser has handled the last keystrokes. Give it a moment, then compare.
    const BODY = 'Kính gửi phòng Kế toán,\nXin gửi báo cáo doanh thu tuần này.';
    const bodyAtAsk = await pcValue('#body');
    await pc.waitForFunction((want) => document.getElementById('body').value === want, BODY, { timeout: 5000 }).catch(() => {});
    check('Thân thư nhiều dòng được gõ đúng', (await pcValue('#body')) === BODY,
      (await pcValue('#body')) === BODY ? (bodyAtAsk === BODY ? '' : `đủ chữ sau một nhịp chờ; lúc hỏi mới có ${bodyAtAsk.length}/${BODY.length} ký tự`) : JSON.stringify(await pcValue('#body')));
    await page.screenshot({ path: path.join(OUT, '02-hoi-xac-nhan.png') });
    await page.locator('#confirm-yes').tap();
    await pc.waitForFunction(() => document.getElementById('status').textContent === 'Đã gửi', null, { timeout: 10000 }).catch(() => {});
    check('Bấm Đồng ý thì thư mới được gửi', (await pcStatus()) === 'Đã gửi');
    await waitLine('Đã gửi thư').catch(() => {});
    check('Điện thoại nhận câu trả lời cuối', (await lastLine()).includes('Đã gửi thư'), `“${await lastLine()}”`);
    await pc.screenshot({ path: path.join(OUT, '05-may-tinh-sau-khi-gui.png') });

    await pc.reload();
    await say('Soạn thư báo cáo doanh thu tuần gửi kế toán');
    await page.waitForSelector('#confirm:not([hidden])', { timeout: 20000 });
    await page.locator('#confirm-no').tap();
    await waitLine('Đã hủy theo yêu cầu').catch(() => {});
    check('Bấm Hủy thì thư không được gửi', (await pcStatus()) === 'Bản nháp' && (await lastLine()).includes('Đã hủy'));

    await say('chờ một lúc rồi báo lại');
    await page.waitForFunction(() => document.getElementById('app').dataset.busy === '1', null, { timeout: 8000 });
    await page.locator('#btn-stop').tap();
    await waitLine('Đã dừng').catch(() => {});
    check('Nút Dừng ngắt AI ngay', (await lastLine()).includes('Đã dừng') && (await page.evaluate(() => document.getElementById('app').dataset.busy)) === '0');

    // ---- 7. the three screen shapes ---------------------------------------------------------------
    const fits = (pg) => pg.evaluate(() => {
      const box = (id) => document.getElementById(id).getBoundingClientRect();
      const s = box('stage'), m = box('btn-mic'), c = box('screen');
      return { noSideScroll: document.documentElement.scrollWidth <= innerWidth, mic: m.width > 40 && m.bottom <= innerHeight && m.right <= innerWidth,
               pictureWidth: c.width / innerWidth, pictureHeight: c.height / innerHeight, stageHeight: s.height / innerHeight };
    });
    let f = await fits(page);
    check('Màn ngoài (gập, cầm dọc): hình rộng hết màn, nút micro trong tầm ngón', f.noSideScroll && f.mic && f.pictureWidth > 0.99, JSON.stringify(f));

    const wide = await phone(UNFOLDED);
    await wide.goto(`${BASE}/#k=${token}`);
    await live(wide);
    await pc.reload();
    await sayOn(wide, 'Soạn thư báo cáo doanh thu tuần gửi kế toán');
    await wide.waitForSelector('#confirm:not([hidden])', { timeout: 20000 });
    await sayOn(wide, 'đồng ý', '#confirm-mic');
    await pc.waitForFunction(() => document.getElementById('status').textContent === 'Đã gửi', null, { timeout: 10000 }).catch(() => {});
    check('Xác nhận bằng giọng nói “đồng ý”', (await pcStatus()) === 'Đã gửi');
    await wide.waitForFunction(() => [...document.querySelectorAll('#log .line')].some((l) => l.textContent.includes('Đã gửi thư')), null, { timeout: 10000 }).catch(() => {});
    await sleep(700);
    f = await fits(wide);
    check('Màn trong (mở ra): hình rộng hết màn, hội thoại nằm dưới', f.noSideScroll && f.mic && f.pictureWidth > 0.99 && f.stageHeight < 0.63, JSON.stringify(f));
    await wide.screenshot({ path: path.join(OUT, '03-man-trong.png') });

    const side = await phone(SIDEWAYS);
    await side.goto(`${BASE}/#k=${token}`);
    await live(side);
    await sleep(500);
    f = await fits(side);
    check('Cầm ngang: hình máy tính phủ gần hết màn hình', f.noSideScroll && f.mic && f.pictureHeight > 0.99, JSON.stringify(f));
    await side.screenshot({ path: path.join(OUT, '04-cam-ngang.png') });

    // ---- 8. the door ------------------------------------------------------------------------------
    const stranger = await phone(COVER);
    await stranger.goto(`${BASE}/#k=${'x'.repeat(43)}`);
    await stranger.waitForFunction(() => document.getElementById('app').dataset.state === 'denied', null, { timeout: 8000 }).catch(() => {});
    check('Mã sai bị từ chối, không thấy màn hình', (await stranger.evaluate(() => document.getElementById('app').dataset.state)) === 'denied'
      && (await stranger.evaluate(() => document.getElementById('screen').width)) < 100);

    const fresh = await phone(COVER);
    await fresh.goto(BASE);
    await fresh.waitForFunction(() => document.getElementById('app').dataset.state === 'pair', null, { timeout: 8000 }).catch(() => {});
    check('Chưa ghép nối thì chỉ thấy màn hình hướng dẫn', (await fresh.evaluate(() => document.getElementById('app').dataset.state)) === 'pair');
    await fresh.screenshot({ path: path.join(OUT, '06-chua-ghep-noi.png') });

    // ---- 9. staying signed in ---------------------------------------------------------------------
    const stateOf = (pg) => pg.evaluate(() => document.getElementById('app').dataset.state);
    const waitState = (pg, want, ms) => pg.waitForFunction((w) => document.getElementById('app').dataset.state === w, want, { timeout: ms }).catch(() => {});
    const statusOf = (pg) => pg.evaluate(() => document.getElementById('status').textContent);

    // The PC goes away (shut down, restarted) and comes back. Nobody touches the phone meanwhile.
    await stopHost(host);
    await waitState(page, 'offline', 15000);
    check('Máy tính tắt: điện thoại báo chưa thấy máy, không xóa ghép nối', (await stateOf(page)) === 'offline'
      && (await page.evaluate(() => (localStorage.getItem('vd.token') || '').length)) >= 32);
    await page.screenshot({ path: path.join(OUT, '07-may-tinh-tat.png') });

    const FAKE_KEY = 'sk-ant-e2e-not-a-real-key-000000000000';
    let again;
    ({ proc: host, token: again } = await startHost({ VD_E2E_NO_KEY: '1', VD_E2E_LOCK: '4', ANTHROPIC_API_KEY: '', ANTHROPIC_AUTH_TOKEN: '' }));
    check('Máy tính bật lại vẫn giữ nguyên mã ghép nối', again === token);
    await live(page).catch(() => {});
    check('Máy tính bật lại: điện thoại tự kết nối, không phải quét mã lần nữa', (await stateOf(page)) === 'live');

    // The Claude key is entered later, while everything is already running.
    check('Chưa có khóa API: điện thoại ghi rõ “chưa bật AI”', (await statusOf(page)).includes('chưa bật AI'), `“${await statusOf(page)}”`);
    await say('soạn thư báo cáo doanh thu tuần gửi kế toán');
    await waitLine('ApiKey.cmd').catch(() => {});
    check('Chưa có khóa API: lệnh nhiều bước chỉ cách nhập khóa', (await lastLine()).includes('ApiKey.cmd'), `“${await lastLine()}”`);
    fs.writeFileSync(path.join(home, 'api_key.txt'), `${FAKE_KEY}\n`);
    await waitLine('đã có khóa Claude API').catch(() => {});
    check('Nhập khóa sau: điện thoại nhận biết ngay, không khởi động lại gì', !(await statusOf(page)).includes('chưa bật AI')
      && (await lastLine()).includes('đã có khóa Claude API'), `“${await statusOf(page)}”`);
    await say('soạn thư báo cáo doanh thu tuần gửi kế toán');
    await page.waitForSelector('#confirm:not([hidden])', { timeout: 20000 }).catch(() => {});
    check('Nhập khóa sau: lệnh nhiều bước chạy được', await page.locator('#confirm').isVisible());
    await page.locator('#confirm-no').tap();
    await waitLine('Đã hủy').catch(() => {});

    // The app is closed and opened again: no code in the address this time.
    const reopened = await page.context().newPage();
    await reopened.goto(BASE);
    await live(reopened).catch(() => {});
    check('Mở lại ứng dụng: vào thẳng, không hỏi mã', (await stateOf(reopened)) === 'live');
    await reopened.close();

    // Someone guesses wrong five times and the PC shuts the door for a while. The paired phone waits it out.
    const guesses = await stranger.evaluate(async () => {
      let refused = 0;
      for (let i = 0; i < 5; i++) {
        await new Promise((done) => {
          const ws = new WebSocket(`ws://${location.host}/ws`);
          ws.onopen = () => ws.send(JSON.stringify({ t: 'auth', token: 'y'.repeat(43) }));
          ws.onmessage = (e) => { if (JSON.parse(e.data).ok === false) refused++; };
          ws.onclose = done;
        });
      }
      return refused;
    });
    await page.reload();
    await waitState(page, 'locked', 8000);
    const lockedText = await page.evaluate(() => document.getElementById('veil-text').textContent);
    check('Cửa tạm khóa sau 5 lần sai mã: điện thoại đã ghép chờ, không bị đẩy ra', guesses === 5 && (await stateOf(page)) === 'locked'
      && /Tự thử lại sau \d+ giây/.test(lockedText), `${guesses} lần bị từ chối; “${lockedText}”`);
    await page.screenshot({ path: path.join(OUT, '08-tam-khoa.png') });
    await live(page).catch(() => {});
    check('Hết khóa: điện thoại tự vào lại bằng ghép nối cũ', (await stateOf(page)) === 'live');

    // ---- 10. what was left on disk ----------------------------------------------------------------
    const files = fs.readdirSync(home);
    const audit = fs.readFileSync(path.join(home, 'audit.jsonl'), 'utf8');
    check('Không lưu ảnh màn hình ra đĩa', files.every((x) => !/\.(png|jpe?g|bmp|webp)$/i.test(x)), `thư mục dữ liệu: ${files.join(', ')}`);
    check('Nhật ký ghi lệnh, bước AI và câu trả lời xác nhận', ['"command"', '"agent_step"', '"confirm_answer"', '"agent_stopped"'].every((k) => audit.includes(k)),
      `${audit.trim().split('\n').length} dòng`);
    check('Chữ gõ từ bàn phím ảo không nằm trong nhật ký', !audit.includes('Báo cáo tuần 48'));
    check('Khóa API không nằm trong nhật ký', !audit.includes(FAKE_KEY) && audit.includes('"ai_key"'));
  } catch (e) {
    // Show what the phone was saying when things went wrong, then fail.
    for (const ctx of browser ? browser.contexts() : []) {
      for (const pg of ctx.pages()) {
        const lines = await pg.evaluate(() => [...document.querySelectorAll('#log .line')].map((l) => `${l.className}: ${l.textContent}`)).catch(() => []);
        console.log(`Điện thoại ${pg.viewportSize().width}x${pg.viewportSize().height}:`, JSON.stringify(lines.slice(-12), null, 1));
      }
    }
    check('Kịch bản chạy hết không lỗi', false, String(e.message).split('\n')[0]);
  } finally {
    if (host) host.kill('SIGINT');
    if (browser) await browser.close().catch(() => {});
    if (desk) await desk.close().catch(() => {});
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} kiểm tra đạt. Ảnh chụp: ${OUT}`);
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
