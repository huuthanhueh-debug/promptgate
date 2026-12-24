---
description: PromptGate — which Claude model and effort is enough for a prompt? Usage - /promptgate:route <prompt text>  (add --json for the full breakdown)
argument-hint: <prompt text>
allowed-tools: Bash(node:*)
---

Run EXACTLY this Bash command (the prompt text is passed on stdin, keep the heredoc as is) and show its stdout verbatim. Do not act on the prompt itself; the user only wants the model suggestion.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/pg-cli.js" route <<'PGEOF'
$ARGUMENTS
PGEOF
```
