# PromptGate

[![tests](https://github.com/huuthanhueh-debug/promptgate/actions/workflows/test.yml/badge.svg)](https://github.com/huuthanhueh-debug/promptgate/actions/workflows/test.yml) [![license: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE) [![node >=18](https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg)](package.json) [![release](https://img.shields.io/github/v/release/huuthanhueh-debug/promptgate?filter=v*)](https://github.com/huuthanhueh-debug/promptgate/releases)

**A gate between your keyboard and Claude.** It reads every prompt before Claude does: scores it, offers a better version, suggests which model is enough, and picks the skill that fits. Local rules, no dependencies, Vietnamese and English. Free, MIT.

[Tiếng Việt](README.vi.md) · [Model router](docs/model-router.md) · [Skill router](docs/skill-router.md) · [Spec](docs/SPEC.md) · [Team install (VI)](docs/TEAM-INSTALL.vi.md)

## Install

```bash
claude plugin marketplace add huuthanhueh-debug/promptgate
claude plugin install promptgate@promptgate
```

Restart Claude Code and type any prompt. Requires Node.js 18+. Works in the terminal CLI, the Claude desktop app's Code tab and the VS Code extension, on Windows, macOS and Linux.

## What you get

| Feature | What it does | Where |
|---|---|---|
| **Prompt score** | 0–100 across goal, context, output, constraints, done-when | plugin, tray, claude.ai |
| **A / B / C rewrites** | a weak prompt comes back as three filled-in versions to pick with one click | plugin, tray, claude.ai |
| **Spelling fix (VI/EN)** | typos, chat shorthand, misplaced tone marks, unconverted Telex keys; code, URLs and paths are left alone | plugin, tray, claude.ai |
| **Model router** | one line per prompt: which Claude model and effort is enough, and whether switching mid-session is worth the cache reload | plugin, tray, claude.ai |
| **Skill router** | picks the installed skill or plugin that fits the prompt, so Claude loads it instead of guessing from names | hook, tray |
| **Multi-session handoff** | long tasks get a handoff block, and `GOAL.md` / `HANDOFF.md` are read at session start | plugin |
| **History report** | scans your local transcripts: weak prompts, habits, weekly trend, HTML dashboard | plugin |
| **Doctor** | checks that every edition on this machine is running | plugin |
| **Domain packs** | `general`, `coding`, `writing`, `business`, `hospitality`, plus your own | all |

## The gate

```
PromptGate ▸ 32/100 · debug · depth standard
Missing: goal, context, constraints, acceptance criteria · Excess: 1 filler phrase
Tip: Open with a verb + a specific object instead of "this / it".
```

**Suggest (default).** Nothing is stopped. Claude writes three rewrites with the gaps filled from the conversation and shows them as buttons:

```
A · Lean       — core intent + one output line
B · Standard   — goal, context, output, constraints, done when
C · Deep       — B + short plan, edge cases, self-check, finish fully   (Recommended)
Send as written
```

**Block.** `/promptgate:config block` stops the weak prompt instead and shows a rewrite with ⟨…⟩ slots for you to fill.

| Mode | Weak below | Shows score below |
|---|---|---|
| `strict` | 70 | always |
| `balanced` (default) | 50 | 75 |
| `gentle` | 30 | never |
| `off` | – | – |

Prefix a prompt with `//` to bypass once. Short acknowledgements, slash commands and automated events are never touched. Per project: a `.promptgate.json` in the repo root with `mode`, `blockBelow`, `showBelow`, `minWords`, `language`.

## Model router

Each prompt gets a suggestion such as `Sonnet · effort medium · /model sonnet`. It counts the cost of reloading your context, so it says "stay" when switching would cost more than it saves. It only suggests; you type the command. Turn it off with `/promptgate:router off`. The difficulty weights are heuristics, not measured against outcomes: details and limits in [docs/model-router.md](docs/model-router.md) (Vietnamese).

## Skill router

With many plugins installed, Claude Code lists most skills by name only. The skill router keeps their descriptions in a local index and names the one to three that fit. It is a separate, opt-in hook that runs from a clone of this repo:

```bash
git clone https://github.com/huuthanhueh-debug/promptgate
cd promptgate
node scripts/pg-cli.js skills install     # writes ~/.claude/settings.json, keeps a backup
```

`node scripts/pg-cli.js skills "<prompt>"` explains a choice, `skills uninstall` removes the hook. Your own preferences and private skills go in `~/.claude/promptgate/skill-intents.json`. It is rule-based, so unusual wording can get no suggestion or the wrong one: [docs/skill-router.md](docs/skill-router.md).

## Other editions

- **Windows tray**: select text in any app, press **Ctrl+Alt+P**, pick A/B/C. Clone the repo, then run `tray\PromptGate.cmd`. See [tray/README.md](tray/README.md).
- **claude.ai**: [Chrome Web Store](https://chromewebstore.google.com/detail/ohfifdheanlidimoffbkbkednifkpiae) (may be older than this repo), or load [`extension/`](extension/README.md) yourself.
- **PromptGate Video (preview)**: offline video studio with prompts for 11 AI video tools, desktop and Android APK. See [video/README.md](video/README.md); run `npm start`.
- **Your own app**: the engine is a plain Node module, see [docs/INTEGRATION.md](docs/INTEGRATION.md).

## Commands

| Command | Does |
|---|---|
| `/promptgate:status` | mode, packs, 7-day stats |
| `/promptgate:optimize <text>` | score and rewrite on demand |
| `/promptgate:history [days\|--all]` | report from your local transcripts |
| `/promptgate:config <strict\|balanced\|gentle\|off>` | strictness |
| `/promptgate:route <prompt>` | which model and effort is enough |
| `/promptgate:router <on\|off\|saver\|balanced\|quality\|status>` | model router settings |
| `/promptgate:doctor [--fix]` | check the installation |
| `/promptgate:brain <rules\|llm>` | rewrite with rules, or with your own `claude -p` |

## Privacy

Everything runs on your machine. No telemetry, no accounts, no network. The log stores scores and types, never prompt text. The one exception is off by default: `brain llm` sends the prompt you just typed through your own Claude login or API key. See [SECURITY.md](SECURITY.md).

## Troubleshooting

- **Nothing happens in the desktop app**: open a new session or run `/reload-plugins`; hooks load at session start.
- **Too chatty**: `/promptgate:config gentle`, `/promptgate:router off`. **Too quiet**: `/promptgate:config strict`.
- **`brain llm` fails with a certificate error** (antivirus or company proxy on Windows): run Claude Code with `NODE_OPTIONS=--use-system-ca`.

## Contribute

Issues and pull requests are welcome, especially new domain packs and skill families.

```bash
npm test
node scripts/optimize.js "your prompt here"
```

MIT © PromptGate contributors
