# JustGit

[![CI](https://github.com/encyc/JustGit/actions/workflows/ci.yml/badge.svg)](https://github.com/encyc/JustGit/actions/workflows/ci.yml)
[![release](https://github.com/encyc/JustGit/actions/workflows/release.yml/badge.svg)](https://github.com/encyc/JustGit/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Tauri 2](https://img.shields.io/badge/Tauri-2-24c8db)](https://tauri.app)

English · [简体中文](README.zh-CN.md)

A desktop Git client that explains what it is about to do. Nothing writes to your
repository until you have seen the plan: the commit graph preview, the file
changes, the conflict warnings and the exact `git` commands that will run. It
covers everyday Git work (files, commits, branches, merges, worktrees, remotes,
stashes, conflicts) and the GitHub pull-request lifecycle on top of your existing
`gh` login — without turning itself into a pile of unexplained buttons.

![JustGit workspace: commit graph, file changes, inline diff with overview minimap, PR list and plan queue](assets/screenshot-workspace.png)

![JustGit pull request view: an inline review thread on a changed line, with the merge box below](assets/screenshot-pr.png)

## What it does

**Plan → Preview → Apply.** Pick operations into a plan queue (commit, branch
create/switch/delete, merge with `--ff-only` / `--no-ff` / `--squash`, worktree
add/remove, fetch, pull, push, stage/unstage/discard, stash push/apply/pop/drop).
JustGit simulates the whole queue without touching your working tree, shows the
resulting graph and file changes, and only then applies it — step by step, with
a journal so a failed run can be rolled back.

**Every operation is explained.** Each option states its consequence and how
reversible it is (`safe`, recoverable via reflog, destructive). Each step shows
its real `git` argv with flag-by-flag explanations, and every command that runs
is written to a persistent CLI command log drawer (exit code, duration, output).

**A real workspace.** A project switcher in the top-left corner instead of a
tab strip; a commit graph with lanes and inline
file lists; an always-present diff viewer with inline/split views, file/diff
scope, previous/next change navigation and a pixel-accurate overview minimap; syntax highlighting for diffs,
source files and markdown code blocks (Python, TypeScript, JavaScript, Rust,
Go, C/C++, Java and more); markdown file preview; Image and binary fallbacks;
three-way conflict resolver (base / ours / theirs / result)
with continue, skip, abort and whole-plan rollback.

**Worktrees first.** Create worktrees under a configurable per-project root
(default `.worktrees/`, auto-added to `.git/info/exclude`), run parallel work per
worktree, switch view targets without losing your place.

**Remotes and stashes.** Fetch (with optional prune), pull, push (with optional
upstream setup), remote branches, and a stash panel that honours your settings
defaults; remote writes always go through the plan preview.

**GitHub pull requests.** Based on the `gh` CLI you already have logged in
(version 2.40+): browse and filter PRs, see the PR for the current branch in the
sidebar and status bar, read the conversation, checks, commits and per-file
diffs, create a PR from prefilled title/body (with template + commit list,
head-pushed guard), approve / request changes / comment, post inline review
comments and resolve/reply to threads, merge (merge / squash / rebase, optional
remote-only branch delete, fork PRs protected), close, reopen and mark ready.
Settings → GitHub manages `gh` accounts: in-app device-flow login, multi-account
switching, logout with confirmation, credential-source and missing-scope hints.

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
pnpm test                                             # vitest (unit + component)
pnpm exec tsc --noEmit                                # TypeScript check
pnpm build                                            # frontend only
cargo test --manifest-path src-tauri/Cargo.toml       # Rust tests (fake gh runner, temp repos)
```

The GitHub area in developer mode requires `gh auth login` on the machine (or
sign in from Settings → GitHub).

## Releases

Push a `v*` tag to build and publish installers for all six targets via
[`.github/workflows/release.yml`](.github/workflows/release.yml); a manual run
of that workflow is a dry run that only uploads installers to the run page.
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
| `src-tauri/src/exec/` | Plan executor, journal, rollback, conflict state machine |
| `src-tauri/src/github/` | `gh` client, binary lookup, auth parsing, PR reading/writing argv builders |
| `src-tauri/src/commands/` | Tauri IPC commands (git, settings, logs, gh) |
| `docs/git-ui-feature-matrix.md` | Live checklist & roadmap of Git UI operations (implemented vs. planned) |
| `docs/superpowers/` | Design specs and implementation plans (Chinese) |

## License

[MIT](LICENSE)
