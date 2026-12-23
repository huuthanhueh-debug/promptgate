# Changelog

## Unreleased — Deck
- New `deck/`: PromptGate Deck turns an Android tablet on a USB-C cable into a touch control panel for a Windows PC.
  - Zero-dependency Node server on `127.0.0.1`; the tablet connects through `adb reverse`, and every call needs a pairing key.
  - A long-running PowerShell agent (`deck/win/agent.ps1`) opens apps, focuses windows, sends key combos and pastes text.
- Tablet UI (installable web app):
  - swipeable pages of buttons;
  - focus-or-launch for apps;
  - a strip that follows the foreground app (Excel, Word, Zoom, Teams, Explorer, AI chats);
  - "frequent at this hour" buttons learned from use;
  - one-tap AI actions on the PC selection;
  - prompt templates with live PromptGate scoring and an "Upgrade" button;
  - lunar date and countdowns;
  - on-tablet editor for buttons and pages, with undo of the last save.
- AI token usage from local logs:
  - Claude Code (exact, deduplicated by message and request id), Codex CLI and Gemini CLI;
  - today, 7 and 30 days, by tool, model and project;
  - Claude's 5-hour window: time left, burn rate, projection, and comparison with earlier peaks;
  - API-equivalent cost at published prices.
  - Web chats are listed as not measurable.
- Windows install: `deck\win\Cai-dat.cmd` checks Node.js, downloads Android platform-tools, adds autostart and a desktop icon. `Go-cai-dat.cmd` removes them.
- Tests: `tests/deck.js` (lunar calendar, key combos, pricing, log parsing on fixtures, config validation, dry-run actions, server end to end; on Windows also the real PowerShell agent), wired into CI.
- Deck 1.3.0, tablet app 1.3.0 (versionCode 4): connects after a cold start with nobody touching the cable.
  - A tablet missing from adb's list, an adb server that stopped answering and an adb installed later were never repaired; all three are now. The adb server is started without shared pipes, and every adb call has a hard time limit.
  - The tablet app resets its own USB link when the PC stays silent (`selfReplug`), and a dark tablet lights up on connect (`wakeTablet`).
  - `boots.json` records how each start went; shown by `Trang-thai.cmd`, which also spots a Startup entry switched off in Task Manager. The watchdog task also runs at sign-in.
- Claude, as of 23 December 2026: a "Claude" page (Desktop, Cowork, Code, Duet and more) through `claude://` links, prompts sent to Desktop, Cowork or Code without typing into a window, a strip for Claude Code in a terminal, `Them-trang-Claude.cmd` for existing installs, old Claude Desktop buttons follow the app to its new place, prices for Opus 5.6, Sonnet 5.6 and long Haiku 5.5 prompts, corrected cache price for Fable 5.1.
- Connect after a restart:
  - The tablet is mapped and the deck opened first; the app check, update, authorization setting and keep-awake settings follow, so a slow `dumpsys` or an install can no longer hold the connection back (a missing app is still installed before the first open).
  - Two starts at logon (Startup shortcut and the watchdog task) can no longer become two decks on two ports: a port holder that resets or stays silent is asked up to 5 times before it counts as a stranger, a port freed meanwhile is taken, and a request that never answers no longer hangs the start.
  - The first `adb devices` after boot may take 25 s (it starts the adb server); later ones keep 6 s.
- App stays on the deck (Android app 1.2.0, versionCode 3):
  - Back needs two presses within 2 s; edge strips are left to the deck; a killed web view is rebuilt in place (paused 3 s if it dies twice in 30 s); the page pauses only when the screen is stopped; renderer kept at foreground priority; Safe Browsing look-up off and a dark window background for a faster, flash-free cold start.
  - PC: `keepAlive` (default on) puts the app on the battery whitelist, allows background running and sets the active standby bucket, again every 30 min; the reopen no longer waits twice and starts about 5 s after the last page leaves (`nudge`); each reopen records the app state (dead, background, foreground) and Android's exit reason in the log, `/api/health` and `Trang-thai.cmd`.
- Home screen: Claude Desktop, Chrome and Outlook lead the first page of a new install. For an existing install, `deck\win\Them-man-hinh-chinh.cmd` (`deck/tools/home-tiles.js`) copies your own tile for each (or adds a default one) to the front of the first page, saves through the running server (previous save kept), and does nothing when they are already there.
- Always on, second pass (no manual replug, rerun or app restart):
  - `Start-Deck.vbs` supervises the server and restarts it after a crash; a Task Scheduler watchdog every 5 min restarts the launcher; USB selective suspend is turned off.
  - adb heal ladder for an `offline` tablet (reconnect, then restart the adb server), rebuild of all mappings after PC sleep, periodic check that the port mapping still answers.
  - The page watches a 10 s server heartbeat and reconnects when the stream goes silent; service worker cache `deck-shell-v4`.
  - Android app 1.1.0 (versionCode 2): waits and retries on HTTP errors, recovers from a killed web view. The PC installs or updates it from `deck/app` (`installApp`).
  - `/api/health` (no key, no secrets) and `deck\win\Trang-thai.cmd` for an outside check.
  - `Kiem-tra.cmd` now also sets up the Startup and Desktop shortcuts, the watchdog and USB power; `Go-cai-dat.cmd` removes the watchdog too.
- Responsiveness (tap on the tablet → app in front on the PC):
  - One `launch` call per tap: focus the open window if there is one, otherwise start the program. For a few seconds after a start, a watcher thread brings the program's window to the front once it appears, including the browser window that received a new tab. It stops when a newer tap arrives or the user picks another window.
  - Focus escalates only as far as needed: plain request after a zero-length mouse input, shared input queue, Alt, Alt+Tab call. The same input wakes a sleeping display.
  - Window lookup moved into C# with `QueryFullProcessImageName`; it no longer enumerates every process per window. Store apps resolve to their own process (Calculator, Settings).
  - Web tiles with a title pattern only look at browser windows, so a terminal titled "claude" is never picked.
  - USB: plug and unplug are seen at once (`adb track-devices`); a lost port mapping is restored; a re-plug no longer stacks browser tabs (the open page reconnects, and Chrome reuses its tab).
  - HTTP keep-alive of 10 minutes, no Nagle delay, a 15 s keep-warm ping, 0.8 s reconnect, and `/api/*` routed past the service worker so an idle worker never delays a tap.
  - Settings shows cable round trip and the last tap's total and PC time, with a 20-ping "Đo độ nhạy" test.
- Android app (`deck/android`, `PromptGate-Deck.apk`):
  - a full-screen window onto the deck: no address bar, screen kept on, immersive mode, and a "waiting for PC" screen that retries every 1.5 s while the cable is out;
  - no permission except network; it loads only `127.0.0.1` / `localhost` (plain http allowed for those two only) and refuses every other address;
  - the server starts the app when it is installed on the tablet (Chrome otherwise); the address with the pairing key is remembered, so the launcher icon works alone;
  - built with `deck/android/build.sh` from the command-line SDK tools (no Gradle), signed with a local key kept outside the repository.
- Always on: the launcher restarts the server if it dies (waits 3 s, growing to 60 s; `Cai-dat.cmd -Uninstall` stops the launcher first); `Kiem-tra.cmd` also sets up the start-with-Windows shortcut and desktop icon; the PC reopens the deck on a plugged-in tablet that lost it (`keepOpen`, default on); the tablet's adb authorization timeout is switched off (`keepAuthorized`, default on); a stopped watcher no longer opens the tablet.
- Port: the deck now uses 7790 (7788 is the office widget's). Older configs on 7788 move to 7790. If a port is held by another program the server tries the next one (up to +9), logs it, writes `port.txt`, and the adb mapping and tablet address follow; a second start still detects a running deck and exits.
- `deck\win\Kiem-tra.cmd`: one double-click checks every link (Node.js, server, adb, USB permission, port mapping, app installed, tablet reaches the deck), repairs what it can, and writes a report without the pairing key.
- Light on weak tablets (Galaxy Tab A7 Lite class):
  - Lite mode, on by itself when the browser reports 4 GB of RAM or less: flat tiles, no shadows, no looping animations, instant page change on tab tap. Settings → "Chế độ nhẹ" sets Auto, On or Off per device.
  - The tablet redraws a part only when its markup changed; the PC card updates its figures in place; nothing is drawn while the screen is off, and one redraw catches up on return.
  - The clock wakes once a minute instead of every 20 s; the cable latency moved out of the status chip, which no longer redraws every 15 s.
  - The server sends PC load only when a figure moves (3 points of CPU, 2 of RAM) or once a minute.
  - Be Vietnam Pro is served by the PC (`deck/public/fonts`, SIL OFL 1.1) and kept by the service worker: the first screen no longer waits for Google Fonts, and the deck works on a tablet without internet.
  - Cards, tiles and the strip are layout-contained, so a change inside one does not re-lay out the rest.

## 1.4.0 — 2026-11-26 — spelling and handoff
- Spelling auto-fix for English and Vietnamese (`scripts/lib/spell.js`), shared by every edition through `cleanFiller()`: common typos, teen-code shorthand (`ko` → `không`), Vietnamese tone marks on the wrong vowel (`cuả` → `của`, `sưả` → `sửa`), Telex keys left unconverted (`YTooi` → `Tôi`), and `i`/`im` → `I`/`I'm` in English text only. Code spans, URLs, paths and file names are never touched.
- Where you see it: the plugin's suggest prompt tells Claude to fix spelling in all three versions; the tray popup lists each fix (`Spelling fixed: a → b`) and A/B/C use the corrected words; the claude.ai extension rewrites with the same fixer.
- Handoff structure for multi-session work: `analyze()` returns `handoff {needed, present, path}`. When a prompt looks multi-session (a cue such as "continue" or "hôm qua", or a folder path) and does not name `HANDOFF.md` yet, version C ends with a 6-line handoff block in the prompt's language and the tip line mentions `HANDOFF.md`. A and B stay short.
- New `SessionStart` hook `scripts/session-boot.js`: when the project folder (or its `_handoff/`) has `GOAL.md` / `HANDOFF.md`, it adds a short boot instruction so the session reads them first. Fails open; `handoff.enabled: false` in `config.json` turns the block and the hook off.
- Tray: waits up to 90 s for the engine, shows a "system is busy" balloon after 3 s and logs slow runs (`node slow: …`, `node timeout after …`), so an overloaded machine no longer looks like a dead engine.
- Extension: the bundle built from this tree (`npm run build:ext`) has spelling and the handoff block. The Chrome Web Store build does not change until a new zip is submitted.
- `.gitignore` covers `_handoff/` and the local recovery-codes folder.

## 1.3.1 — 2026-11-03 — doctor
- New `/promptgate:doctor [--fix]` (`npm run doctor`): one command that checks every edition on this machine — plugin registration and a live hook run, Windows tray process, claude.ai bundle freshness, the optional virtual-office widget — and with `--fix` starts the tray and rebuilds the extension. `--json` for scripts; exit 1 only when the plugin or hook is broken.
- Tests: `tests/doctor.js` (helpers with synthetic input + a real run in a temp config dir), wired into `node tests/run.js`.
- Gumroad listing got a cover image (the A/B/C panel screenshot).

## 1.3.0 — 2026-11-03 — everything is free
- No more Pro tier. The four domain packs (`coding`, `writing`, `business`, `hospitality`) now ship in `packs/` next to `general`; tier-2 rewrite (`/promptgate:brain llm`) and the full history report (per-project, weekly, 20 weakest, HTML dashboard) need no key.
- `/promptgate:activate` only prints a note; `isPro()` always returns true so older callers keep working. `scripts/build-pro.js` removed.
- Packs dropped into `~/.claude/promptgate/packs/` are still merged (custom packs); copies of built-in packs there are skipped, so machines that installed the old Pro zip are not double-loaded.
- Docs: README EN/VI, SPEC, team install guide, launch posts updated. Gumroad listing switched to $0 and referenced from the other toolkits' receipts.

## Unreleased — Chrome extension for claude.ai (preview)
- New `extension/`: Manifest V3 extension. A "PG nn" badge sits by the composer and updates as you type. Ctrl+Shift+P or a click opens a panel with score, missing dimensions and three rewrites (A Lean / B Standard / C Deep). Choosing one replaces the composer text; nothing is sent.
- The engine is bundled from `scripts/lib/` by `npm run build:ext` (no copy). Node-only parts (`fs`, `path`, `os`) are swapped for browser shims.
- Popup: on/off, threshold, depth profile, suggestion language, Pro key stored locally (does not unlock Pro in the extension yet).
- Permissions: `storage` and claude.ai only. No network calls.
- 0.1.1: panel buttons were unclickable (focus inside the panel rebuilt it mid-click); multi-line rewrites are now inserted via a synthetic paste so each line stays its own paragraph. Verified on the live claude.ai.
- 0.1.2: panel height is capped to the space available above or below the composer (it ran off-screen at 1280×800). Store screenshots added in `extension/store/`.
- 0.1.3: bundles all five packs (general, coding, writing, business, hospitality) like the plugin; the unused Pro key field is gone from the popup. Zip rebuilt for the store.
- 0.1.4: bundles the 1.4.0 engine (spelling auto-fix, handoff block in version C). Zip built for the store (`dist/promptgate-extension-0.1.4.zip`); not submitted yet.
- 0.1.2 submitted to the Chrome Web Store on 2026-11-03 and approved. Listing: https://chromewebstore.google.com/detail/ohfifdheanlidimoffbkbkednifkpiae

## 1.2.0 — 2026-11-02
- Phase 2: **Windows tray with a global hotkey** (`tray/`). Select a prompt in any app, press Ctrl+Alt+P, get score, task type, missing dimensions and three filled-in rewrites A Lean / B Standard / C Deep next to the cursor; click or press A/B/C to copy, optional paste-over. Same engine via Node (`tray/core.js`), PowerShell 5.1 + WinForms host, nothing to install: `tray\PromptGate.cmd` or `npm run tray`.
- Rule-based A/B/C composer (`tray/lib/compose.js`): fills context from paths, URLs, error lines, `@file` mentions and the source window title; per-type default constraints so B has no empty placeholders. Tier 2 (Pro) button reuses `brain-llm.js`.
- Tray menu: enable/disable, change hotkey, paste-over, tier 2, open history, open data folder, start with Windows, quit. Settings live in `config.json` under `tray`.
- Tray scores are logged as `action: "tray"` (no prompt text) and show up in `/promptgate:history`.
- Tests: `tests/tray.js` (composer, core bridge, config, logging), wired into `node tests/run.js`.

## 1.1.0 — 2026-11-02
- New default `suggest` mode: weak prompts are no longer stopped. The hook asks Claude to write three expert rewrites (A Lean / B Standard / C Deep) with every gap filled from conversation context and to offer them as clickable choices plus "Send as written". Nothing to retype.
- Classic gate kept as `/promptgate:config block`.
- Status shows the active action; log records `suggest` events.

## 1.0.0 — 2026-11-02
- First release: UserPromptSubmit gate with 7-dimension scoring, VI/EN rewrite, depth profiles, cooldown and bypass.
- Commands: status, optimize, history, config, brain, activate.
- Local history scanner with Markdown report (Pro: per-project, weekly trend, HTML dashboard).
- Free pack `general`; Pro packs `coding`, `writing`, `business`, `hospitality` (sold separately).