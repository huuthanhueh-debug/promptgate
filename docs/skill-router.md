# Skill router

Picks the skill or plugin that fits a prompt, so Claude loads the right one instead of guessing.

**Why:** with about 1,000 skills installed, Claude Code lists most of them to Claude by name only (the descriptions do not fit). The router keeps the descriptions in a local index and hands Claude one to three that fit. No model call, no network, no dependency.

## Where it runs

| Place | What happens |
|---|---|
| Claude Code (hook) | On every prompt, `scripts/skill-hook.js` tells Claude which skill to load first. Claude shows the choice as one quoted line. |
| Tray (Ctrl+Alt+P) | The popup shows a `Skill:` line, and versions A/B/C carry `Skill: nạp ... trước khi làm`. |

When nothing fits, it says nothing.

## Commands

```
node scripts/pg-cli.js skills "<prompt>"     which skill would be picked, and why
node scripts/pg-cli.js skills status         hook, index and settings
node scripts/pg-cli.js skills on | off       switch it without touching the hook
node scripts/pg-cli.js skills install        add the hook to ~/.claude/settings.json (backup kept)
node scripts/pg-cli.js skills uninstall      remove the hook
node scripts/pg-cli.js skills index          rescan now (it also rescans by itself every 12 hours)
node scripts/pg-cli.js skills catalog        write dist/DANH-MUC-SKILL.md
npm run test:skills
```

## How it chooses

1. A skill written by name (`/plugin:skill`, `` `name` ``, "dùng skill X") wins.
2. A plugin written by name: the best skill inside that plugin.
3. Task families in `scripts/lib/skill-intents.js` (Vietnamese and English, with or without accents). These are the built-in preferences; yours go in the file below.
4. A framework or product name that is also in a skill's name (Laravel, Cloudinary).

Only skills the session really has are offered, when the session's list can be read. "Đừng hỏi lại" swaps the question-asking brainstorming skill for the planning one.

## Your own preferences and private skills

`~/.claude/promptgate/skill-intents.json` is read on top of the built-in families, so you never have to edit the repo:

```json
{ "intents": [
  { "id": "video", "use": ["my-video-skill", "hyperframes"] },
  { "id": "shop", "en": "shop operations", "need": "acme", "strong": "publish|this week", "p": 3, "use": ["my-shop:ops"] }
] }
```

An entry with a built-in `id` changes only the fields you give. A new `id` adds a family and needs `strong` (a regex) and `use`. A bad entry is skipped; an unreadable file is ignored.

## Settings

`~/.claude/promptgate/config.json`:

```json
{ "skills": { "enabled": true, "max": 3, "echo": "auto", "exclude": ["zoominfo:*", "ecc:council"] } }
```

## Limits

- It recommends. Claude makes the final call, and what the user wrote wins.
- Rules, not understanding: a task described in unusual words gets no suggestion.
- Skills served by MCP servers and most built-in ones are not on disk. They are offered only if a family names them or the session lists them.
- The hook points at this folder. If the folder moves, prompts still go through, without suggestions: run `skills install` again.
- Programs that call `claude -p` in the background get nothing, so their output stays clean. `"headless": true` in the settings above turns it on for them.
- Its log (`skills-log.jsonl`) keeps time, session id and skill names, never the prompt.
