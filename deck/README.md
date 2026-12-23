# PromptGate Deck

An Android tablet on a USB-C cable becomes a touch control panel for a Windows PC:
- buttons for apps, sites, folders, key combos and prompt templates;
- a strip that changes with the app in front on the PC;
- an AI token-usage panel read from local logs.

*Tiếng Việt: [README.vi.md](README.vi.md)*

## What it does

| Part | Behaviour |
|---|---|
| Swipeable pages | Work, AI, Finance, PC; add, edit and reorder buttons on the tablet itself |
| Focus or launch | App buttons bring the window forward when it is already open |
| Context strip | Excel, Word, Zoom, Teams, File Explorer, and AI chats in the browser each get their own buttons |
| Frequent now | With no context match, the strip shows the buttons you press around this hour |
| One-tap AI | Select text on the PC, tap Summarise / Translate / Rewrite: the selection goes to the right AI |
| Prompt templates | Fill the ⟨fields⟩; PromptGate scores the prompt live and "Upgrade" swaps in the better version |
| AI tokens | Today, 7 and 30 days; by tool, model and project; Claude's 5-hour window |
| Lunar calendar | Today's lunar date and countdowns to lunar or solar dates |

## Token sources

| Tool | Source | Accuracy |
|---|---|---|
| Claude Code | `~/.claude/projects/**/*.jsonl` | exact per reply |
| Codex CLI | `~/.codex/sessions/**/*.jsonl` | exact per `token_count` event |
| Gemini CLI | `~/.gemini/tmp/*/chats/session-*.json` | exact per message |
| claude.ai, ChatGPT, Gemini web | none | not measurable: these sites publish no token counts |

Costs are API-equivalent at published prices; subscriptions do not pay them. The 5-hour percentage compares the current window with your largest earlier window, not with the real plan limit, which is not published.

## Install

1. Windows: install Node.js 18+ and run `deck\win\Cai-dat.cmd`. The installer fetches adb (Android platform-tools), adds autostart and a desktop icon, then starts the server.
2. Tablet: enable Developer options, then USB debugging. Plug in the cable and tap Allow. The deck opens by itself; use "Add to Home screen" for fullscreen.

The deck uses port 7790 (7788 belongs to the PromptGate office widget). If another program holds 7790, the deck moves to the next free port by itself and tells the tablet; the port in use is in `%USERPROFILE%\.promptgate-deck\port.txt`.

If the tablet stays on "waiting for PC": double-click `deck\win\Kiem-tra.cmd`. It checks Node.js, the server, adb, the tablet's permission and the port mapping, repairs what it can (starts the server, maps the port, installs the app, opens the deck), and copies a short report to the clipboard.

Small 8 to 9 inch tablets (Galaxy Tab A7 Lite and similar) get a compact landscape layout below 1120 CSS px. On Samsung devices set `"browserPackage": "com.android.chrome"` so the deck opens in Chrome rather than Samsung Internet.

## Always on

Switch the PC on and plug the tablet in: nothing else is needed. Run `deck\win\Cai-dat.cmd` (or `Kiem-tra.cmd`) once; it sets up everything below.
- **PC side.** The launcher (`Start-Deck.vbs`, from the Windows Startup folder) restarts the server if it dies, waiting 3 s growing to 60 s. A Task Scheduler job ("PromptGate Deck watchdog", every 5 min) starts the launcher again if it was killed or never ran. USB selective suspend is switched off so Windows does not power the port down.
- **Cable.** adb is watched live. After sleep, a re-plug or a tablet restart, the port is mapped again. A tablet shown as `offline` is healed by `adb reconnect`, then by restarting the adb server; `unauthorized` is only logged (it needs one tap on the tablet: "Always allow"). After the PC wakes from sleep, every mapping is rebuilt.
- **Cold start.** A tablet that is plugged in but missing from adb's list gets a fresh adb server after 12 s, then after 30 s, 60 s and so on up to every 10 min (only on a PC that has had a tablet before). An adb server that stops answering is replaced, an adb installed later is picked up without a restart, and a spare copy of adb is kept in `~/.promptgate-deck/platform-tools`. The cable is set up before anything else the server does.
- **Self re-plug.** When the PC on the other end stays silent for 45 s, the tablet app (1.3.0) switches USB debugging off and on, which to the PC looks like the plug being pulled and put back; then after 2, 7 and 20 min, and every 30 min. The PC grants the app `WRITE_SECURE_SETTINGS` over the cable for this one switch. `"selfReplug": false` turns it off and takes the permission back. It does nothing while Developer options are off.
- **Wake up.** Connecting lights up a dark tablet (`"wakeTablet": false` turns this off). A PIN or pattern still asks.
- **Record.** The last 20 starts are in `~/.promptgate-deck/boots.json`; `Trang-thai.cmd` shows the last 5 with the seconds each link took.
- **Tablet app.** If the cable stays in but the deck is gone (app closed or swiped away), the PC opens it again within about 30 s (`"keepOpen": false` turns this off). The PC also installs or updates the bundled app (`deck/app/PromptGate-Deck.apk`) on the tablet by itself (`"installApp": false` turns this off); some tablets ask for confirmation, see Android app.
- **Page.** The server sends a heartbeat every 10 s. If the page hears nothing for 25 s, or the stream is closed, it reconnects by itself, so a link that died silently no longer needs an app restart. The app waits and retries on HTTP errors and restarts a killed web view.
- **After a restart.** The tablet is mapped and the deck opened first, housekeeping (app update, settings) after. Two starts at logon never become two decks.
- **App stays put.** One stray Back or edge swipe no longer leaves the deck (Back twice within 2 s does). A killed web view is swapped in place instead of restarting the screen. The PC asks Android not to put the app to sleep (battery whitelist, background allowed, active standby bucket; `"keepAlive": false` turns this off) and, when the app is gone, reopens it about 5 s later and logs why: `app: dead|background|foreground` and Android's own exit reason (for example `LOW_MEMORY`) in `deck.log`, `/api/health` and `Trang-thai.cmd`.
- **Authorization.** Android revokes a PC's USB debugging approval after 7 days of no use. The PC switches that timeout off on the tablet (`"keepAuthorized": false` leaves it alone).
- **Check from outside.** `deck\win\Trang-thai.cmd` prints a status table (server, tablet, watchdog, USB power) and exits 0 when all is well. The same facts are at `http://127.0.0.1:7790/api/health`, with no key and no secrets.

## Home screen

A new install starts with Claude Desktop, Chrome and Outlook at the front of the first page. On an existing install, double-click `deck\win\Them-man-hinh-chinh.cmd`: your own tile for each program (on any page) is copied to the front of the first page, a default tile is added when you have none, and nothing is moved or deleted. Run it twice and the second run does nothing. Undo on the tablet: Settings, "Khôi phục bản trước".

## Claude page

New installs get a "Claude" page: Claude Desktop, new chat, new Cowork task, new Code session (through Claude's own `claude://` links), Claude Duet, Artifacts, Projects, Code on the web, skills and connectors, usage limits, what's new, and Claude Code in a terminal. "Claude Desktop", "Cowork" and "Claude Code" are also places a prompt can be sent to: the text travels in the link, Claude fills it in, and you press send. A strip with Claude Code's shortcuts appears while it runs in a terminal. Buttons saved with the old `AnthropicClaude\claude.exe` path open the new app by themselves.

On an existing install, double-click `deck\win\Them-trang-Claude.cmd`: it adds the page after your last one and changes no existing button.

## Responsiveness

- A tap focuses the app's open window, or starts the app and brings its window forward as soon as it appears (up to 15 s, so slow starters such as Excel still land in front). Web tiles bring forward the browser window that got the new tab.
- Each tap wakes a sleeping display. Focus changes escalate only as far as Windows requires.
- The HTTP connection stays open, `/api/*` bypasses the service worker, and a re-plugged cable reconnects in about a second.
- Settings → "Đo độ nhạy" measures the cable round trip (usually under 15 ms) and shows the last tap's total and PC time.

## Android app

`PromptGate-Deck.apk` (built from `deck/android`, see its README) is a full-screen window onto the same page: no address bar, screen always on, and a waiting screen while the cable is out. Install it once; from then on the PC starts it when you plug in. Without it, the deck opens in the browser as before.

## Lite mode

Tablets that report 4 GB of RAM or less (the Galaxy Tab A7 Lite reports 2 or 4) switch to lite mode by themselves: flat tiles, no shadows, no looping animations, and a tab tap jumps straight to its page. Settings → "Chế độ nhẹ" sets Auto, On or Off for that device only.

In every mode the deck redraws only what changed, draws nothing while the screen is off, and loads no file from another site: the font is served by the PC and kept by the service worker.

Measured with Chrome's CPU throttled 6x at the A7 Lite's 893 × 533 CSS px:

| | Before | Lite mode |
|---|---|---|
| Main-thread work while idle, per minute | 728 ms | about 200 ms |
| Layouts while idle, per minute | 22 | 2 to 4 |
| First paint | 456 ms | 124 to 144 ms |
| Requests to other sites | 12 (Google Fonts) | 0 |
| Tap through 5 tabs and back | 1435 ms | about 340 ms |

## Security

- The server listens on `127.0.0.1` only; the tablet reaches it through `adb reverse` over the cable.
- Every call needs the pairing key in `~/.promptgate-deck/key.txt`.
- There is no arbitrary-shell action, and `javascript:`, `data:` and `file:` URLs are rejected.

## Develop

- `npm run test:deck` runs the tests (`node tests/deck.js --part=adb-boot` one slow part, so parts can run side by side); any OS works, since the server uses a dry-run agent off Windows.
- `DECK_DRY_RUN=1 DECK_NO_ADB=1 npm run deck` runs the UI without Windows or a tablet.
- `DECK_DRY_FG="EXCEL|Book1 - Excel"` fakes a foreground window, to check the context strip.
