# JustGit

[![CI](https://github.com/encyc/JustGit/actions/workflows/ci.yml/badge.svg)](https://github.com/encyc/JustGit/actions/workflows/ci.yml)
[![release](https://github.com/encyc/JustGit/actions/workflows/release.yml/badge.svg)](https://github.com/encyc/JustGit/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Tauri 2](https://img.shields.io/badge/Tauri-2-24c8db)](https://tauri.app)

English · [简体中文](README.zh-CN.md)

A desktop Git client for everyday work with confirmations, explanations and a
guarded backend. Actions execute immediately after you confirm them; there is no
persistent plan queue. The operation path runs a backend simulation gate before
a write, records a journal for rollback, and opens the conflict resolver when
Git stops. Direct file edits share the same per-repository write lock. JustGit
covers files, commits, branches, merges, worktrees, remotes, stashes and
conflicts, plus the GitHub pull-request lifecycle on top of your existing `gh`
login.

![JustGit workspace: Linear floating canvas, top context bar, Changes & Graph split, and per-hunk staging diff](assets/screenshot-workspace.png)

![JustGit conflict resolver: focused per-hunk Current vs Incoming cards with unchanged context folded](assets/screenshot-conflict.png)

![JustGit pull request view: an inline review thread on a changed line, with the merge box below](assets/screenshot-pr.png)

## What it does

**Guarded, immediate operations.** Commit, branch create/switch/rename/delete,
merge with `--ff-only` / `--no-ff` / `--squash`, cherry-pick, revert, reset,
rebase, tag create/push/delete, worktree add/remove, fetch, pull with
merge/ff-only/rebase, push, stage/unstage/discard, and stash
push/apply/pop/drop all run from the UI. Each confirmed operation is preflighted
by the backend before it runs; failures and conflicts go through the journaled
rollback and conflict resolver. There is no multi-operation queue or virtual
graph preview.

**Explanations where you choose.** Guided dialogs state consequences and
reversibility (`safe`, recoverable via reflog, destructive). The Cherry-pick
preview shows its steps' real `git` argv with flag-by-flag explanations; executed
commands are recorded in the persistent CLI learning log.

**A modern floating workspace.** A top context bar with Project / Worktree /
Branch popovers, one-click Merge, Cherry-pick, Pull/Push, Remote & Stash (with
Tags), PR popover, and an integrated multi-tab native PTY terminal (`xterm.js` +
`portable-pty`) that lifts cleanly beneath the workspace. The
left rail stays dedicated to a resizable **Changes + Commit Graph** split. The
diff viewer supports inline/split views, diff/full-file scope, contiguous
change-block navigation, **per-hunk Stage / Unstage / Discard**, partial-stage
(`Unstaged | Staged`) switching, pixel-accurate overview minimap, syntax
highlighting, markdown preview, file history, blame, commit/branch compare,
reflog browser, and a **per-hunk conflict resolver** with Current vs Incoming
cards, optional full-file compare/editor, and a clean return-to-workspace flow.

**Worktrees first.** Create worktrees under a configurable per-project root
(default `.worktrees/`, auto-added to `.git/info/exclude`), run parallel work per
worktree, switch view targets from the top context bar without losing your place.

**Remotes, stashes and tags.** Fetch (with optional prune), pull (merge /
ff-only / rebase), push (with optional upstream setup), remote branches,
stashes, and local/annotated tag management; remote writes use the same
preflight and rollback path as other operations.

**GitHub pull requests.** Based on the `gh` CLI you already have logged in
(version 2.40+): browse and filter PRs from the top bar popover, jump straight
to the current branch's PR badge, read the conversation, checks, commits and
per-file diffs, create a PR from prefilled title/body (with template + commit
list, head-pushed guard), approve / request changes / comment, post inline
review comments and resolve/reply to threads, merge (merge / squash / rebase,
optional remote-only branch delete, fork PRs protected), close, reopen and mark
ready. Settings → Providers manages `gh` accounts and GitLab/Bitbucket tokens.

**Settings, updates and i18n.** A settings modal (Appearance, Diff & Preview, Git
behaviour, GitHub, Command log, About, current project/worktree) persisted to
`~/.justgit/settings.json`; dark / light / follow-system themes; full
Chinese / English UI; the backend returns structured message codes so both
languages stay in sync. Settings → About checks the signed update manifest
(`latest.json` in the latest GitHub release), downloads and installs the new
version in place and restarts the app — no reinstall.

**Safety rules.** No implicit stash, no automatic push, no force push; all git
and `gh` invocations are argv-only (no shell); destructive actions ask for
confirmation; failed writes roll the UI back to the saved state.

**Feature matrix & roadmap.** See [Git UI Feature Matrix](docs/git-ui-feature-matrix.md)
for the live checklist of implemented, partially implemented, and planned Git UI
operations.

## Requirements

- **Git ≥ 2.38** (checked at startup)
- **`gh` ≥ 2.40** (only for the GitHub area; the rest of the app works without it)
- Prebuilt installers: macOS (Apple silicon / Intel `.dmg`), Linux (AppImage /
  `.deb`, x64 / arm64), Windows (NSIS `.exe`, x64 / arm64)

## Install

Download the installer for your platform from
[Releases](https://github.com/encyc/JustGit/releases).

macOS builds are ad-hoc signed (no Apple Developer ID), so Gatekeeper questions
the first launch. On macOS 15 or later: open the app once, dismiss the dialog,
then allow it under **System Settings → Privacy & Security → Open Anyway**. On
older versions: right-click the app and choose **Open**. Clearing the quarantine
flag with `xattr -cr /Applications/JustGit.app` skips the prompt instead.

Build from source:

```bash
pnpm install
pnpm tauri build        # writes installers to src-tauri/target/release/bundle/
```

Prerequisites for Tauri 2: Node 24 + pnpm 10, stable Rust, and the platform
toolchain (Xcode command line tools on macOS; on Linux `libwebkit2gtk-4.1-dev`,
`libayatana-appindicator3-dev`, `librsvg2-dev`, `libxdo-dev`, `patchelf`; on
Windows WebView2, preinstalled on Windows 11).

## Development

```bash
pnpm tauri dev                                        # desktop app with hot reload
pnpm check                                            # typecheck, lint, format check, tests, build
pnpm test                                             # vitest (unit + component)
pnpm typecheck                                        # TypeScript check
pnpm build                                            # frontend only
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml       # Rust tests (fake gh runner, temp repos)
```

The GitHub area in developer mode requires `gh auth login` on the machine (or
sign in from Settings → GitHub).

## Releases

Push a `v*` tag to build and publish installers for all six targets via
[`.github/workflows/release.yml`](.github/workflows/release.yml); a manual run
of that workflow is a dry run that still runs all verification gates first,
then only uploads installers to the run page. Every release run checks that the
package, Tauri and Cargo versions agree.
Besides the installers, the workflow signs each platform's updater artifact
with `TAURI_SIGNING_PRIVATE_KEY` and publishes `latest.json`, which installed
apps read from `releases/latest/download/latest.json`. The macOS bundles are
ad-hoc signed (`APPLE_SIGNING_IDENTITY`, `-` unless that secret holds a real
Apple identity), which is what keeps Gatekeeper from calling them damaged. The
tag must match the version in `package.json`, `src-tauri/tauri.conf.json` and
`src-tauri/Cargo.toml`.

```bash
git tag v0.1.0 && git push origin v0.1.0
```

## Project layout

| Path | What lives there |
|---|---|
| `src/` | React 19 + Zustand UI: store, i18n dictionaries, diff/graph components, settings, GitHub PR views |
| `src-tauri/src/git/` | Git CLI adapter, argv-only execution, version gate |
| `src-tauri/src/ops/` `sim/` | Operation model, explanations, zero-copy simulation / preflight |
| `src-tauri/src/exec/` | Operation executor, journal, rollback, conflict state machine |
| `src-tauri/src/github/` | `gh` client, binary lookup, auth parsing, PR reading/writing argv builders |
| `src-tauri/src/commands/` | Tauri IPC commands (git, settings, logs, gh) |
| `docs/git-ui-feature-matrix.md` | Live checklist & roadmap of Git UI operations (implemented vs. planned) |
| `docs/superpowers/` | Design specs and implementation plans (Chinese) |

## License

[MIT](LICENSE)
