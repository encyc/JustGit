# Changelog

All notable changes to JustGit are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and JustGit follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Entries start at 0.1.1; 0.1.0 and earlier live in the commit history only.

English · [简体中文](CHANGELOG.zh-CN.md)

## How this file is maintained

- Add an entry under **Unreleased** in the same change set that makes the
  change. Pick the subsection that fits: Added, Changed, Deprecated, Removed,
  Fixed, Security. Leave out the ones you don't use.
- Say what someone will notice and why it matters. Implementation detail belongs
  in the commit message.
- To cut a release, rename **Unreleased** to `## [x.y.z] - YYYY-MM-DD`, add a
  fresh **Unreleased** section above it, and add the compare link at the bottom.
- [CHANGELOG.zh-CN.md](CHANGELOG.zh-CN.md) mirrors this file. Update both.
- When a change adds, completes, or modifies a Git UI capability, update
  [docs/git-ui-feature-matrix.md](docs/git-ui-feature-matrix.md) in the same
  change set so the checklist stays in sync.

## [Unreleased]

### Changed

- **License.** JustGit is now distributed under the MIT + NO CLAUDE License
  (`MITNC-1.0`) instead of MIT. See [LICENSE](LICENSE) and
  [the-shop/mitnc](https://github.com/the-shop/mitnc).

## [0.2.2] - 2026-12-20

### Fixed

- **Images open directly.** Selecting a PNG, JPEG, GIF, WebP, BMP, AVIF or ICO
  file now shows the image in the main viewer immediately, with zoom controls in
  the toolbar. Image files no longer need the preview pane or its toggle;
  Markdown and other text previews still use it.

## [0.2.1] - 2026-12-20

### Added

- **Command palette and shortcut help.** `Cmd/Ctrl+Shift+P` opens one search
  over commands, branches, commits, and workspace files. `?` lists shortcuts for
  the current workspace and `F1` lists all of them. Destructive actions now ask
  for confirmation, and switching branches from the palette confirms the target
  before running.
- **Verified undo.** A successful operation offers Undo only when every step has
  a recorded inverse and the repository fingerprint is known. Before rolling
  back, JustGit checks that the repository has not changed since the operation
  and asks for confirmation.
- **Guided conflict resolution.** The resolver derives its current step from
  the actual selection state. Editing the full result disables block shortcuts
  until the user explicitly chooses to discard that manual edit.
- **Image file preview.** The preview pane now shows PNG, JPEG, GIF, WebP, BMP,
  AVIF and ICO files from the worktree and from historical commits, with zoom
  that scales from the fitted view. Formats are recognised from the file
  contents, embedded images are capped at 20 MB, and other binary files keep
  the existing notice.
- **Inline blame in the diff.** Selecting a file now fetches `git blame`
  automatically and shows each diff row's author and short commit on the left,
  with a distinct color for each author. Blame no longer lives behind a
  preview-pane toggle; read failures stay out of the way of the diff and offer
  a retry.

## [0.2.0] - 2026-12-18

### Security

- Conflict-file reads and resolutions no longer follow symlinks outside the
  worktree, and direct Git file edits now share the operation executor's
  per-repository write lock. Operation inputs are validated before execution,
  including option-like refs, path escapes, invalid object ids and Push
  refspecs, and the unused terminal command was removed.

### Fixed

- File history actions now restore and revert files correctly when the path is
  absent from the chosen commit (including root commits), and Patch export
  writes exactly the selected commits with non-colliding names.
- `pull --rebase` and interactive rebase conflicts now resume the right phase:
  reword, squash and fixup are applied once after resolution, and an upstream
  that advanced independently is no longer rejected by interactive-rebase
  preflight.
- Interrupted sessions recover more safely: journal writes are atomic, already
  completed undo records are skipped on retry, and rollback refuses to claim
  success when an exact checkpoint no longer matches.
- Stale repository reads can no longer replace newer snapshots, write outcomes
  or settings; Diff and Blame refresh after repository changes; the watcher
  coalesces trailing events without dropping the final one; a failed settings
  load blocks overwriting the file with in-memory defaults.

### Changed

- Removed the remaining dead plan-queue store/actions and obsolete copy; the
  CLI drawer now shows executed-command history only and README/feature-matrix
  claims match the actual single-operation preflight flow.
- Added the frontend/Rust IPC name contract, Biome and rustfmt/clippy gates,
  release verification, and a Windows Rust test leg.

## [0.1.15] - 2026-12-18

### Added

- **Commit file context menu**: right-clicking any file inside an expanded commit
  in the graph now offers View Diff, View File History, Compare with Working Tree
  (opens a dedicated `vs WIP` diff tab), Restore file to this commit, Revert this
  commit's changes to file (both with confirmation), Copy file path, and Reveal in
  Finder.
- **Interactive rebase**: interactive rebase todo editor with reordering, pick /
  reword / squash / fixup / drop actions, and rollback-to-branch recovery.
- **Patch import/export and empty/signed commits**: export commits as `.patch`
  files, apply local patch files, and create `--allow-empty` or GPG/SSH-signed
  commits directly from the commit box.

### Fixed

- **Non-blocking network errors**: failed `fetch`, `pull`, or `push` attempts no
  longer leave an active session lock blocking subsequent Git operations.
- **Remote popover layout & translations**: streamlined the sync buttons into a
  single row with pull mode driven from Settings, widened popovers, and refined
  UI copy.

## [0.1.14] - 2026-12-17

### Added

- **Remote management**: a "Manage remotes" dialog in the Remote & Stash panel
  lists each remote with its fetch URL and supports editing the URL, renaming,
  deleting, and adding new remotes. Every write runs the same transaction
  pipeline: add, retarget, and rename roll back exactly (remove, restore the
  old URL, rename back); deleting also removes the remote's tracking refs and
  is called out in the preview as not recoverable.
- **Detached-HEAD checkout**: the commit graph's context menu gains "Check out
  this commit (detached HEAD)". The rollback returns to the branch — or
  re-detaches at the previous HEAD when there was none.
- **Worktree lock, unlock, and move**: the worktree popover's context menu can
  lock or unlock a worktree (the list now reports each worktree's locked
  state) and move one to a new location with its uncommitted changes; both
  roll back to the exact prior state.
- **Reuse recent commit messages**: a clock button in the commit box lists the
  last ten distinct full messages; picking one fills the message field.

### Fixed

- **Merge commits no longer show as empty**: clean merges produced no file
  list and no diff (`git diff-tree` and `git show` print the empty combined
  diff for merges), so recent merge commits appeared to carry no changes.
  Merge commits now show their first-parent diff — what the merge brought in.

## [0.1.13] - 2026-12-17

### Changed

- **Direct execution across all Git actions**: every Git action (commits, merges,
  cherry-picks, resets, reverts, rebases, branch/worktree/tag/stash management,
  and local repo config edits) now runs immediately while keeping the underlying
  transaction safety net, conflict resolution workspace, and rollback recovery.
- **Full-width workspace**: with the right-hand plan sidebar removed, the diff
  viewer, PR panel, conflict resolver, and embedded terminal now span the entire
  main area.

### Removed

- **Plan queue UI mode**: removed the right-hand Plan Sidebar, the topbar `Plan`
  toggle, "Add to Plan" buttons in modals and the commit bar, and the commit
  graph before/after preview overlay.

## [0.1.12] - 2026-12-17

### Added

- **Set or remove a branch's upstream**: a branch context-menu entry opens a
  dialog that points the branch at a remote-tracking ref (with suggestions
  from the remote branches) or unticks to stop tracking. Only the tracking
  binding changes, and the rollback restores the previous binding — unsetting
  it again when there was none.
- **Branch from a stash** (`git stash branch`): a stash context-menu entry
  names a new branch that starts at the stash's original base commit with the
  stash applied as uncommitted changes. The rollback rewinds, switches back,
  deletes the branch, and re-stores the dropped stash entry, so nothing the
  user stashed is lost.
- **Clear all stashes**: a header action in the stash section, behind a
  confirmation that states the removal cannot be undone. It joins the plan
  queue like every destructive step; the preview shows how many entries will
  go.
- **Fetch all remotes and fetch tags**: the Remote & Stash panel gains a
  "Fetch all" button (`git fetch --all`, no remote pick needed) and an
  "Include tags" checkbox (`--tags`) that also applies to a single-remote
  fetch.
- **Worktree prune**: a header action in the worktree popover drops stale
  worktree metadata (`git worktree prune`) through the plan queue; directories
  that still exist are never touched.
- **Repository-level config editor**: Settings → Git gains a repository
  section listing every `git config --local` entry, with commit-identity
  shortcuts (user.name / user.email) and per-row set and remove controls.
  Writes join the plan queue, and the rollback restores the previous value or
  removes a key that did not exist before.
- **Ignore files from the changes tree**: untracked files gain two context
  menu entries — append to `.gitignore`, or local-only `.git/info/exclude` —
  deduplicated on write and followed by an immediate status refresh. This is
  an app-side file edit, so it takes effect without a plan.

## [0.1.11] - 2026-12-17

### Added

- **Native multi-tab PTY terminal**: a new Terminal button next to Plan in the
  top bar raises a resizable xterm.js + portable-pty terminal panel beneath the
  workspace and Plan Queue, supporting multiple persistent tabs, full ANSI
  colors, and interactive shells without a separate input box.
- **Per-hunk staging, unstaging, and discard**: each contiguous change block in
  the WIP diff viewer (both diff-only and full-file modes, inline and
  side-by-side) now exposes Stage Hunk, Unstage Hunk, and Discard actions, plus
  an Unstaged / Staged toggle when a file is partially staged.
- **Tag management**: a Tags section in the Remote & Stash popover lists local
  tags (annotated ones marked) with their target commits; creation runs through
  a modal where an optional message makes the tag annotated, and push and
  delete join the plan queue — delete behind a confirmation, with the
  explainer noting a deleted local tag cannot be restored automatically.
- **Pull rebase mode**: the pull strategy is now a three-way choice
  (merge / fast-forward-only / rebase) next to the Pull button and in
  Settings → Git. Rebase pulls replay local commits onto the remote; the
  simulation verifies the upstream exists and conflicts open the resolver.

### Changed

- **Linear floating workspace redesign**: refreshed dark and light palettes,
  moved Worktree, Branch, Remote/Stash, and PR management into a top context
  bar with dedicated popovers, dedicated the left sidebar to a resizable
  Changes + Graph split, moved error/recovery notices to centered modals,
  enlarged primary action buttons with loading spinners, and removed the bottom
  status bar and CLI log drawer.
- **Conflict resolver redesign**: replaced the cramped three-column default
  view with focused per-hunk Current vs Incoming cards (folding unchanged
  context), optional Compare and raw Editor views, and an explicit Back to
  workspace completion flow.
- The `pullFfOnly` setting is replaced by `pullMode` (merge / ffOnly /
  rebase); existing settings fall back to merge.

### Fixed

- Avoided false "interrupted plan session (state: Executing)" recovery alerts
  when a watcher refresh fired while a long-running plan (such as `git pull`)
  was actively executing.
- Fixed diff hunk navigation showing `1/1` in full-file mode by counting and
  jumping between actual contiguous change blocks instead of `@@` headers.

## [0.1.10] - 2026-12-17

### Added

- **Compare two commits or branches**: select two commits in the graph and a
  "compare" button appears, or right-click a branch to compare it with the
  current one. The dialog lists the head-side commits and the files changed
  from the merge base (`A...B`); each file expands into its diff inline.
- **File history**: the changes panel's file menu opens a per-commit history
  of that file (`--follow`, renames included); a row opens the file as it
  was in that commit.
- **Blame**: the file preview pane gains a blame toggle for text files,
  showing each line's introducing commit, author and number — the worktree
  version for WIP files (uncommitted lines marked as such), the commit's
  version for historical ones.
- **Reflog browser**: a clock button in the graph header opens the branch's
  movement log; every entry can seed a new branch at that point (through the
  usual plan queue) or copy its hash.

## [0.1.9] - 2026-12-17

### Added

- **Clone**: the project hub can clone https / ssh URLs into a picked folder
  and open the result right away. Git runs with the terminal prompt disabled,
  so a missing credential fails fast instead of hanging the window.
- **Commit search**: the graph header gains a search box that merges message
  (case-insensitive), author and hash-prefix matches into one flat, paged
  result list; clicking a result selects it like a graph row. The graph's
  history window also widens from 200 to 1000 commits.
- **Branch rename**: the branch menu can rename a local branch through the
  plan queue; the built-in rollback renames it back.
- **Delete remote branch**: remote branches get a confirmed delete that joins
  the plan queue. The preview notes that a remote ref cannot be restored
  automatically and that the local branch is untouched.
- **Fast-forward-only pull**: a checkbox next to Pull (and a default in
  Settings → Git) sends `--ff-only`; the simulation refuses a diverged pull
  before anything runs.

## [0.1.8] - 2026-12-17

### Added

- **Revert**: right-click any commit in the graph to queue the inverse of it.
  The simulation predicts conflicts (and a revert that would come out empty)
  before anything runs; conflicts open the three-way resolver and the
  sequence continues with `git revert --continue`; rolling the plan back
  restores the pre-revert HEAD.
- **Reset**: right-click a commit to move the current branch pointer to it,
  with soft / mixed / hard explained side by side. `--hard` is refused on a
  dirty worktree, so the built-in rollback can always restore exactly what
  was there; soft and mixed rollbacks mirror their mode and keep the
  worktree's own edits.
- **Rebase**: right-click a branch to replay the current branch's own commits
  onto it. The simulation walks every replayed commit and predicts the first
  conflict; merge commits are dropped (with a warning), as plain `git rebase`
  does. Conflicts resume with `git rebase --continue` or rewind cleanly with
  the plan rollback.
- All three join the plan queue with their exact `git` commands and per-flag
  explanations, like every other write in JustGit.

### Fixed

- The About tab test hard-coded the app version, so every release bumped a
  failing test; it reads the version from package.json now.

## [0.1.7] - 2026-12-17

### Added

- **Bulk staging actions**: the Changes panel header gains stage-all, unstage-all
  and discard-all buttons. Discard asks for confirmation and clears untracked
  files alongside tracked ones; conflicted files are left to the conflict
  resolver instead of being bulk-discarded.
- **Multi-line commit messages**: the commit box is now a resizable textarea;
  Cmd/Ctrl+Enter still commits.
- **Amend keeps the commit body**: checking Amend now loads HEAD's full
  message (subject and body) from git instead of the subject-only text shown
  in the graph, so amending no longer silently drops a commit body. If git is
  unreachable it falls back to the subject.
- **Stash preview**: each stash row has a "view changes" toggle showing its
  patch (untracked files included) before you apply or pop it.
- **Initialize a repository**: the project hub can `git init` a new repository
  in a picked folder and open it right away; the folder picker's prompt now
  matches the action.
- **Force delete, deliberately**: deleting a branch or removing a worktree now
  opens a confirmation dialog with an explicit force checkbox, exposing
  `git branch -D` / `git worktree remove --force` for unmerged branches and
  dirty worktrees. Both still join the plan queue for preview before running.

## [0.1.6] - 2026-12-16

### Added

- **Multi-provider Pull / Merge Requests (GitHub, Gitee, GitLab)**: abstracted PR
  workflows behind a provider layer. GitHub continues to use `gh`; Gitee and
  GitLab (including self-hosted GitLab instances) connect directly via built-in
  HTTP with personal access tokens stored locally in
  `~/.justgit/provider_credentials.json` (`0600` permissions, never logged).
- **Providers settings tab**: replaced the GitHub-only tab with a unified
  Providers panel for managing GitHub CLI accounts alongside Gitee and GitLab
  tokens (save, test connection, and clear).
- **Capability-gated PR UI**: hides unsupported actions per platform (reviews,
  inline comment threads, draft PRs, ready-for-review, rebase merge, and
  delete-branch options) instead of failing at runtime.
- **Commit Amend**: added an "Amend last commit" checkbox in the Changes panel
  that prefills the latest `HEAD` commit message and merges selected files
  (or rewords the message) via `git commit --amend --only` without touching
  other staged files.

## [0.1.5] - 2026-12-16

### Added

- Cherry-pick: a commit's context menu in the Git graph, the new branch menu
  entry, the sidebar toolbar button. Pick one or several commits from a
  branch's first-parent line (or the commits multi-selected in the graph with
  Cmd/Ctrl-click and Shift-click), choose the target branch, and preview the
  result before running. Commits are applied oldest-first in dependency order,
  not in click order.
- The picker marks commits the target already contains (by hash) as "Already
  included", and slower patch-id matching flags "Possibly equivalent" changes.
  Non-contiguous selections show a dependency warning; merge commits ask for a
  Mainline Parent instead of a `-m` number.
- Cherry-pick options: `No Commit` (`-n`, changes land staged), Skip / Keep
  Empty for commits that come out empty, and Edit Commit Message for a single
  commit. The picker runs the same planning simulation as the plan queue and
  shows predicted conflicts, warnings, and the exact Git commands.
- Conflicts during a cherry-pick open the existing 3-way resolver, with the
  per-commit progress (Applied / Conflict / Pending / Skipped / Staged) in the
  header and file pane; continuing may stop again on the next commit. Aborting
  the step rewinds the whole sequence.
- After a cherry-pick finishes, a result dialog maps each original commit to
  the commit it became (new hash, skipped, or staged in `-n` mode). The
  outcome is kept in the journal, so it still shows when later plan steps run.

## [0.1.4] - 2026-12-16

### Added

- Staging a file now shows it in a collapsible "Staged Changes" group at the
  top of the Changes list, with the remaining files below under "Unstaged
  Changes". A file with both staged and unstaged edits appears in both groups;
  when nothing is staged the list stays a single plain list.

## [0.1.3] - 2026-12-16

### Added

- Previous/next change buttons in the diff toolbar, with a position counter
  (1/3), jump to each changed block and keep the counter in step as you scroll.
- Opening a file's diff — from a commit or from the Changes list — scrolls
  straight to its first change (centred when there is room above it) instead
  of keeping the previous file's scroll position.
- Syntax highlighting for diffs, the source-file preview and markdown code
  blocks, covering Python, TypeScript/JavaScript, Rust, Go, C/C++, Java,
  Kotlin, Swift, Ruby, PHP, C#, Bash, JSON, YAML, TOML, Markdown, CSS/Sass,
  HTML/XML, SQL, Dockerfile, Makefile and a few more. Colours follow the active
  light or dark theme; unknown file types stay plain text.
- The sidebar has a search box that filters worktrees (branch or path) and
  local branches as you type; matches open even inside collapsed sections, and
  Escape or the clear button empties it.

### Changed

- Worktrees and local branches are listed most recent first, with `main` always
  pinned on top. Worktrees are dated by the commit they sit on, since git keeps
  no "worktree touched" record.
- An expanded worktree, branch or pull-request list now has a minimum and
  maximum height and scrolls internally, so a long list no longer pushes the
  rest of the sidebar out of reach.

## [0.1.2] - 2026-12-16

### Added

- Resizable panes everywhere: drag the inner edge of the sidebar, plan sidebar,
  file preview, PR file list and conflict columns (double-click restores the
  default). Widths are remembered between launches.
- The diff and its file preview scroll together, keeping them on the same source
  line; markdown previews and split diffs carry per-line anchors for this.
- The status bar shows which `git` version JustGit is driving.

### Changed

- The multi-project tab strip is replaced by a project switcher in the top-left
  corner; the sidebar collapses to a toggle next to it, and Settings is also
  reachable from the project hub.
- macOS: the native title bar is hidden, and the app's own first row now drags
  the window and leaves room for the traffic lights.

### Removed

- Multi-project tabs.

## [0.1.1] - 2026-12-16

### Fixed

- macOS: the app bundle is now ad-hoc signed, so Gatekeeper no longer reports it
  as "damaged" and refuses to open it. There is still no Apple Developer ID, so
  it is not notarized and macOS asks once before the first launch: on macOS 15
  or later, open the app, dismiss the dialog, then allow it under
  System Settings → Privacy & Security → Open Anyway; on older versions,
  right-click the app and choose Open. After copying the app to Applications,
  `xattr -cr /Applications/JustGit.app` skips the prompt.

### Changed

- The release workflow ad-hoc signs the macOS bundle by default
  (`APPLE_SIGNING_IDENTITY`, `-` unless that secret holds a real Apple
  identity) and stops the release when `codesign --verify --deep --strict`
  fails, so an unsealed bundle cannot ship.
- The READMEs explain how to open the app the first time.

[Unreleased]: https://github.com/encyc/JustGit/compare/v0.2.2...HEAD
[0.2.2]: https://github.com/encyc/JustGit/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/encyc/JustGit/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/encyc/JustGit/compare/v0.1.15...v0.2.0
[0.1.15]: https://github.com/encyc/JustGit/compare/v0.1.14...v0.1.15
[0.1.14]: https://github.com/encyc/JustGit/compare/v0.1.13...v0.1.14
[0.1.13]: https://github.com/encyc/JustGit/compare/v0.1.12...v0.1.13
[0.1.12]: https://github.com/encyc/JustGit/compare/v0.1.11...v0.1.12
[0.1.11]: https://github.com/encyc/JustGit/compare/v0.1.10...v0.1.11
[0.1.10]: https://github.com/encyc/JustGit/compare/v0.1.9...v0.1.10
[0.1.9]: https://github.com/encyc/JustGit/compare/v0.1.8...v0.1.9
[0.1.8]: https://github.com/encyc/JustGit/compare/v0.1.7...v0.1.8
[0.1.7]: https://github.com/encyc/JustGit/compare/v0.1.6...v0.1.7
[0.1.6]: https://github.com/encyc/JustGit/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/encyc/JustGit/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/encyc/JustGit/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/encyc/JustGit/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/encyc/JustGit/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/encyc/JustGit/compare/v0.1.0...v0.1.1
