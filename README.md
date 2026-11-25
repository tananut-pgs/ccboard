# ccboard

A terminal board for people who run many [Claude Code](https://claude.com/claude-code) sessions at once.
It answers two questions in one screen:

- Which session is waiting for me?
- Which session is using my tokens?

```
  ccboard 12:21:51   5 need you   1 working   6 stale   today 49k out · 4.5M in   6 stopped hidden

    FOR  RAN  SESSION                      OUTPUT     TODAY out / in   TOTAL out / in   TMUX     DIR

 NEEDS YOU 5 ───────────────────────────────────────────────────────────────────────────────────────────
  9m   12m  chat-redesign-37               ╸━━━━━━━━━ 1k / 228k        14k / 1.8M       -        daywork/chat-redesign
  20m  3m   tananut-profile-ba             ━━━━━━━━━━ 4k / 1.2M        28k / 5.9M       -        work/tananut-profile
  15h       invest-97                      ━━━━━━━━━━ 0 / 0            95k / 5.8M       0:@0.%1  work/invest

 WORKING 1 ─────────────────────────────────────────────────────────────────────────────────────────────
  3m   3m   work-e8                        ━━━━━━━━━━ 44k / 3.0M       44k / 3.0M       0:@0.%2  tananut/work
            └ Find the retention config    ━╸━━━━━━━━ 3k / 200k        Explore · haiku-5-5 · running 2m

 STALE 6 · waiting over a day ──────────────────────────────────────────────────────────────────────────
  3d   1m   work-c0                                                    9k / 275k        -        tananut/work
```

The real screen has colors and icons, which this text sample cannot show.

## Requirements

- Claude Code, with the `claude agents --json` command.
- macOS. It may work on Linux, but that is not tested.
- Node.js. Tested with Node 24 and Claude Code 2.1.331.
- A terminal with truecolor and a [Nerd Font](https://www.nerdfonts.com/). The icons come from the
  Material Design set (`nf-md`).

## Install

ccboard is one file with no dependencies. Clone the repo and link the file into a folder on your `PATH`:

```sh
git clone git@github.com:tananut-pgs/ccboard.git
ln -s "$PWD/ccboard/ccboard.js" ~/.local/bin/ccboard
```

## Use

```sh
ccboard          # full screen, refreshes every 5 seconds, Ctrl-C to quit
ccboard | cat    # prints once as plain text, without colors
```

A good place for it is a small tmux pane that stays open.

## How to read it

### Groups

| Group | Meaning |
|---|---|
| **NEEDS YOU** | The session finished its turn less than a day ago and is waiting for your next message. |
| **WORKING** | The session is busy right now. |
| **STALE** | The session has been waiting for more than a day. You probably forgot it. |

Inside each group, the newest change is on top. Sessions that are stopped (no running process) are
not listed. The top line only counts them.

### Columns

| Column | Meaning |
|---|---|
| `FOR` | How long the session has been in its current state. |
| `RAN` | How long the latest turn ran. A working session counts up. A waiting session shows how long the turn that just ended took. It is empty when Claude Code recorded no duration for that turn, for example when you interrupted it. |
| `SESSION` | The session name from Claude Code. Background sessions also show their state, such as `bg done`. |
| `OUTPUT` | A bar for today's output tokens. The busiest session today gets a full bar, and the others are drawn relative to it. It is not a quota. |
| `TODAY out / in` | Tokens since midnight, local time. |
| `TOTAL out / in` | Tokens over the whole life of the session. |
| `TMUX` | The tmux pane, when Claude Code recorded one. |
| `DIR` | The last two parts of the session's working directory. |

"in" is the sum of fresh input, cache writes and cache reads. It is large because the whole
conversation is sent again on every call. Most of it is cache reads, which cost much less than output.

### Subagents

A subagent that is running appears as a small row under its session. The row shows its task, its
tokens today, its agent type, its model, and how long it has been running.

Session token numbers include the tokens of all their subagents, running or finished.

A subagent counts as running when all three are true:

- It is not marked finished.
- It was not stopped by the user.
- It wrote to its transcript in the last 15 minutes.

The time limit exists because a subagent that dies with its session is never marked finished.

## How it works

ccboard only reads. It never writes to Claude Code's files and never talks to the network.

| Data | Source |
|---|---|
| List of sessions, busy or idle | `claude agents --json` |
| Time of the last state change, tmux pane | `~/.claude/sessions/<pid>.json` |
| Tokens per session, turn duration | `~/.claude/projects/<project>/<session id>.jsonl` |
| Subagents and their tokens | `~/.claude/projects/<project>/<session id>/subagents/` |

Transcripts are parsed again only when their file changes, so a refresh is cheap.

## Limits

- **The files it reads are internal to Claude Code.** Their format is not a public API and can
  change in any release. If ccboard breaks after a Claude Code update, this is the first place to look.
- **"Waiting" means the turn ended.** It is not verified what Claude Code reports while a permission
  prompt is open. A status other than `busy` or `idle` is shown next to the session name.
- **A dead subagent can stay on the board for up to 15 minutes**, and a subagent that is silent for
  longer than that disappears while it is still running.
- **The colors are fixed** to the catppuccin mocha palette. There is no theme setting.
- **Token counts are not costs.** ccboard does not know prices or your plan's limits.
