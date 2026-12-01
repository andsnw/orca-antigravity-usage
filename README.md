# Antigravity Usage for Orca

A status-bar quota meter for **Google Antigravity (`agy`)** inside [Orca](https://github.com/stablyai/orca).

```
AG 62%          ← most constrained window, at a glance
```

Click it to refresh once and open the **Antigravity Usage** panel (it also appears in the right
sidebar with the gauge icon); a toast shows the same reading in one line. The panel draws a bar
per window, with reset countdowns:

```
AG 62%          ← most constrained window, at a glance

Gemini 5h: 32% · Gemini 7d: 98% · Claude and GPT 5h: 0% · Claude and GPT 7d: 0%
```

Orca shipped an Antigravity meter until **v1.4.280**, when it removed the feature on purpose
([PR #50137](https://github.com/stablyai/orca/pull/50137)). This plugin restores the display as
a user plugin, with the same command and parsing rules the built-in meter used.

> [!WARNING]
> **Read [Risks](#risks) before installing.** This plugin reads quota by running
> `agy -p /usage`, the exact mechanism Orca removed because Google supports outside
> integrations only through ACP and because headless `agy` runs have been reported to put
> accounts at risk. Installing and running it is your decision and your responsibility.

- Not affiliated with Google or Stably/Orca.
- No telemetry, no analytics, no network calls of its own.

## Features

- Status-bar chip showing the **worst** (most constrained) quota window, `AG 62%`.
- Tone changes at 80% (`warning`) and 95% (`danger`).
- Click the chip to refresh and open the panel in the right sidebar; the toast shows a one-line
  summary of every window plus the update time.
- **Antigravity Usage** panel: one progress bar per window (Gemini and Claude/GPT, 5-hour and
  weekly), used percentage, live reset countdown and a refresh button with a clear in-progress
  state.
- **Manual only:** nothing runs in the background. agy runs when you click the chip, press
  Refresh in the panel, or run the refresh command.
- Command palette entries: **Antigravity: Refresh usage**, **Antigravity: Show quota details**.
- Configurable `agy` path from **Settings → Plugins**.
- Reads agy's JSON envelope and tolerates log lines around it.
- Zero dependencies; the worker is plain Node ESM.

## Requirements

| Requirement | Details |
| --- | --- |
| Orca | `>= 1.4.280` (desktop app; the plugin uses `statusBar.update`) |
| Antigravity CLI | `agy >= 1.1.11`, installed **on the machine that runs Orca**, and signed in |
| OS | Anything Orca's desktop app runs on (Windows, macOS, Linux) |

Before 1.1.11, `/usage` in print mode spends a billed model turn instead of answering with quota.
Check with:

```sh
agy --version
```

## Install

### From GitHub (recommended)

```sh
orca plugin install fbqweasd/orca-antigravity-usage
```

The first run stops with `approval_required` and prints the exact command to approve. It looks
like this (fingerprint changes with the release):

```sh
orca plugin install fbqweasd/orca-antigravity-usage --approve ap1-…
```

Or use the GUI: **Settings → Plugins → Install…**, paste
`https://github.com/fbqweasd/orca-antigravity-usage`, then approve the requested access.

After approval, the plugin installs as **`fbqweasd.antigravity-usage`** and its chip appears in
Orca's status bar. Nothing runs until you click the chip or press Refresh.

### From a local folder (development)

```sh
git clone https://github.com/fbqweasd/orca-antigravity-usage
cd orca-antigravity-usage
orca plugin dev watch .
```

### Verify

```sh
orca plugin list
```

You should see `fbqweasd.antigravity-usage` with one status-bar item, one sidebar panel and two
commands. If plugins are turned off globally, run `orca plugin system on`.

## Settings

**Settings → Plugins → Antigravity Usage**

| Setting | Default | Notes |
| --- | --- | --- |
| `agyPath` | `agy` | Command name on `PATH`, or an absolute path. Use an absolute path when Orca does not inherit the shell that can find `agy`. |

There is no interval setting: every read is an explicit action in manual mode.

## How it works

Orca's plugin API has no way to add a provider to its built-in usage popup. Instead, this plugin
contributes its own status-bar item and a components panel, and runs:

```sh
agy -p /usage --output-format json --print-timeout 20s
```

with `AGY_CLI_DISABLE_AUTO_UPDATE=true`, a 30-second outer timeout, and a 512 KiB output cap. It
reads `command.data.groups[].buckets[]`:

- `remaining_fraction` → used percentage (`1 - remaining_fraction`, rounded and clamped)
- `window` `5h` / `weekly` → labeled 5h / 7d
- `reset_time` → "resets in 1h 30m"
- buckets with `disabled: true` are unmetered and are not shown

The parsing rules mirror Orca 1.4.279's removed `antigravity-usage-response.ts`, including how it
merges duplicate window labels and skips malformed payloads.

**What this plugin cannot do**

- It cannot add Antigravity to Orca's built-in usage pop-up or Accounts usage rows.
- It cannot restore the `Antigravity Usage` toggle Orca removed from its own settings.
- It does not switch or pool accounts; it reads whichever account `agy` is signed in to.

## Risks

Orca removed its built-in meter with this explanation ([PR #50137](https://github.com/stablyai/orca/pull/50137)):

> Google's Antigravity team has said outside clients are supported only through ACP, and there
> are reports that running `agy -p` headlessly or reading quota outside ACP can get accounts
> flagged. … I also considered keeping the meter off by default behind a toggle, but it would
> still give users a switch that risks their account.

The same applies here. In short:

- This plugin runs `agy -p /usage` when you ask it to, from a third-party app (Orca).
- Google's supported integration path is **ACP**, which does not expose this quota reading.
- There are reports of account flagging from this kind of headless use.

Google staff confirmed the read-only case directly on the AI Developers Forum: "even for
read-only commands like `/usage` or `/credits`, wrapping `agy -p` inside a third-party
application is not supported under consumer plans", and "At this time, there is no native ACP
method or public API to expose consumer quota or credits" ([forum reply, 2026-11-23](https://discuss.ai.google.dev/t/tos-clarification-read-only-agy-p-usage-credits-from-acp-clients-or-native-quota-surface/203283)).
The [FAQ](https://antigravity.google/docs/faq#can-i-use-antigravity-cli-headless-mode-in-third-party-coding-agents-or-automate-account-switching)
and [terms](https://antigravity.google/terms) call third-party access a breach that may suspend
the Antigravity and/or Gemini CLI account. Manual mode removes background polling but does not
make the call itself supported; the only compliant programmatic source today is ACP, which still
reports tokens, not plan quota
([#1045](https://github.com/google-antigravity/antigravity-cli/issues/1045)).

There is no warranty. If that risk is unacceptable, use `agy /usage` interactively instead, or
skip this plugin.

**Permissions.** The plugin uses Orca's `trusted-worker` execution profile: its worker is a
separate Node.js process running as your user, so it can run programs and read files like any
program you run. The plugin only declares the `settings:own` capability and only reads its own
settings. It runs `agy` and nothing else. Read `src/main.mjs` and `src/parse.mjs` — that is the
whole implementation.

**Privacy.** No telemetry. The only traffic is what `agy` itself sends to Google while fetching
quota. The plugin stores nothing on disk; readings live in memory and are lost when the worker
stops.

## Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Chip shows `AG —`, tooltip says `could not start agy` | `agy` is not on the worker's `PATH` | Set `agyPath` to the absolute executable path (`where agy` on Windows, `which agy` elsewhere) |
| `AG —`, tooltip mentions `agy exited with code …` or an unsupported `/usage` | agy is older than 1.1.11, or not signed in | Run `agy --version`; update agy and sign in |
| Numbers stop updating | Rate-limited (`429`) or network/proxy issue | Wait, then run **Antigravity: Refresh usage** |
| Chip is missing entirely | Plugin disabled, status-bar item hidden, or Orca < 1.4.280 | Enable the plugin in Settings → Plugins; check status-bar visibility; update Orca |
| Details command prints nothing useful | No successful read yet | Run **Antigravity: Refresh usage**, then `orca plugin logs` |
| Quota looks wrong versus `agy /usage` | Older agy reported a per-model or unknown window | Update agy; unknown windows are shown by name instead of being relabeled |

Logs: `orca plugin logs` (from a terminal) or the plugin page in Settings.

## Uninstall

```sh
orca plugin uninstall fbqweasd.antigravity-usage
```

For a development folder: `orca plugin dev unload <folder>`.

## Development

No dependencies, no build step.

```
orca-plugin.json      manifest (trusted-worker, status bar item, panel, commands, settings)
src/main.mjs          worker: spawn agy on demand, update the status bar, answer the panel
src/panel.tsx         sidebar panel: one progress bar per quota window
src/parse.mjs         JSON envelope parsing and display formatting
test/parse.test.mjs   parser fixtures, no agy needed
test/worker.test.mjs  worker activation against a stub host, no agy needed
```

```sh
node --test                              # 8 tests, no agy runs
orca plugin validate .                   # manifest validation
orca plugin dev watch .                  # load the folder into Orca and stream logs
orca plugin dev load . --json            # inspect the approval fingerprint
```

Both test files avoid running `agy`, so contributing does not touch a real Google login.

## License

MIT — see [LICENSE](LICENSE).

---

## 한국어 안내

Orca 1.4.280에서 제거된 Antigravity(agy) 사용량 표시를 개인 플러그인으로 되살립니다.
상태바에 `AG 62%` 칩을 표시하고, 클릭하면 오른쪽 사이드바의 **Antigravity Usage** 패널이
열리며 토스트에 4개 윈도우 사용률이 한 줄로 요약됩니다. 패널(게이지 아이콘)은 윈도우별
막대 그래프와 리셋까지 남은 시간을 보여줍니다.

```sh
orca plugin install fbqweasd/orca-antigravity-usage
# approval_required와 함께 출력되는 명령을 --approve <지문> 과 함께 다시 실행
```

- `agy >= 1.1.11`이 Orca와 같은 머신에 설치·로그인되어 있어야 합니다.
- 수동 모드입니다. 백그라운드 실행 없이 칩 클릭, 패널의 새로고침, 새로고침 명령을 실행할 때만
  `agy`가 한 번 돕니다.
- 설정(Settings → Plugins)에서 `agyPath`를 바꿀 수 있습니다.
- **위험**: Orca가 이 기능을 삭제한 이유와 동일하게, Google은 ACP 외 연동을 지원하지 않으며
  헤드리스 `agy -p` 사용이 계정 플래그로 이어질 수 있다는 보고가 있습니다. 설치·실행 여부는
  본인 판단과 책임입니다.
- Orca 기본 usage 팝업에는 넣을 수 없어, 자체 상태바 칩과 사이드바 패널로 표시합니다.
