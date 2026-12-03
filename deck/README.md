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

Small 8 to 9 inch tablets (Galaxy Tab A7 Lite and similar) get a compact landscape layout below 1120 CSS px. On Samsung devices set `"browserPackage": "com.android.chrome"` so the deck opens in Chrome rather than Samsung Internet.

## Responsiveness

- A tap focuses the app's open window, or starts the app and brings its window forward as soon as it appears (up to 15 s, so slow starters such as Excel still land in front). Web tiles bring forward the browser window that got the new tab.
- Each tap wakes a sleeping display. Focus changes escalate only as far as Windows requires.
- The HTTP connection stays open, `/api/*` bypasses the service worker, and a re-plugged cable reconnects in about a second.
- Settings → "Đo độ nhạy" measures the cable round trip (usually under 15 ms) and shows the last tap's total and PC time.

## Security

- The server listens on `127.0.0.1` only; the tablet reaches it through `adb reverse` over the cable.
- Every call needs the pairing key in `~/.promptgate-deck/key.txt`.
- There is no arbitrary-shell action, and `javascript:`, `data:` and `file:` URLs are rejected.

## Develop

- `npm run test:deck` runs the tests; any OS works, since the server uses a dry-run agent off Windows.
- `DECK_DRY_RUN=1 DECK_NO_ADB=1 npm run deck` runs the UI without Windows or a tablet.
- `DECK_DRY_FG="EXCEL|Book1 - Excel"` fakes a foreground window, to check the context strip.
