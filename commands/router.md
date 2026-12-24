---
description: PromptGate — model router settings. Usage - /promptgate:router <on|off|saver|balanced|quality|status>  (saver = cheapest model that is enough)
argument-hint: <on|off|saver|balanced|quality|status>
allowed-tools: Bash(node:*)
---

Run EXACTLY this Bash command and show its stdout verbatim:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/pg-cli.js" router $ARGUMENTS
```
