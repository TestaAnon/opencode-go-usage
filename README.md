# opencode-go-usage

OpenCode Desktop titlebar plugin showing two usage percentages in one pill:

```text
Go 29%  ·  xSI 6%
```

- **Go** is the OpenCode Go usage (monthly, weekly, and 5-hour limits) from the OpenCode server usage API.
- **xSI** is the weekly plan usage for the account signed in to the Grok Build CLI, read with `grok usage --json`.

## Behavior

- Click the pill to refresh both values.
- OpenCode Go refreshes automatically every 30 seconds.
- Grok CLI weekly usage refreshes automatically every 60 seconds.
- Both load once when the plugin starts.
- Hovering shows a compact breakdown with reset times and the local update time.
- Reset times use the computer's local time zone.
- Grok usage refreshes only read the plan limit; they do not start a model turn or consume tokens.

## Install

Copy this folder to the OpenCode Desktop plugins directory:

```powershell
$dst = Join-Path $HOME '.config\opencode\plugins\opencode-go-usage'
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item -Force .\init.ts, .\plugin.toml $dst
```

Reload OpenCode. The plugin requests the `process` capability so it can run `grok usage --json`; approve it in the enable prompt. `grok` must be available on `PATH` (Grok Build CLI installed and signed in).

## Files

- `plugin.toml` — GUI plugin manifest (`opencode-go-usage`).
- `init.ts` — window-half implementation (usage fetchers, timers, titlebar slot).
