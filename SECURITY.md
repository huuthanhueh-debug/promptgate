# Security

PromptGate runs entirely on your machine. The hook reads the prompt from stdin, writes JSON to stdout, and appends a log line (score, type, action; never the prompt text) to `~/.claude/promptgate/log.jsonl`. It opens no network connections except:

- Tier-2 rewrite when `brain` is `llm` (off by default): `claude -p` (your own login) or `api.anthropic.com` with your `ANTHROPIC_API_KEY`, only for the prompt you just typed.

The skill router reads the descriptions of your installed skills and keeps an index and a log of picks (never the prompt text) in `~/.claude/promptgate/`; the model router reads the current session transcript to estimate tokens. Neither uses the network.

History reports read `~/.claude/projects/**/*.jsonl` locally and write to `~/.claude/promptgate/reports/`.

To report a vulnerability, open an issue titled "Security contact" **without any details**; a maintainer will arrange a private channel. Do not put the vulnerability itself in a public issue.
