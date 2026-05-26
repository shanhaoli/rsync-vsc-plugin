# Rsync Sync

A small VS Code / Cursor extension that syncs your workspace with a remote
server using `rsync` over SSH. Authentication is handled entirely by your
existing `~/.ssh/config` — the extension never touches keys or passwords.

## Features

- Push / pull the whole workspace, or just a single file.
- Optional **sync on save** (per workspace).
- Optional **watch mode** (auto-push on create / change / delete).
- Optional **pull** (`remote → local`); can be disabled to make sync push-only.
- Honors `.gitignore` by default (`rsync --filter=':- .gitignore'`).
- Status bar indicator + dedicated Output channel with full rsync logs.
- Works in both VS Code and Cursor (Cursor reuses the VS Code extension API).

## Requirements

- `rsync` available on `PATH` locally (and on the remote — usually preinstalled).
- An SSH host alias defined in `~/.ssh/config`, e.g.

  ```sshconfig
  Host myserver
      HostName 10.0.0.5
      User deploy
      IdentityFile ~/.ssh/id_ed25519
      # Jump hosts, ProxyJump, ForwardAgent, etc. all work — rsync will use them.
  ```

  Verify with `ssh myserver` before configuring the extension.

## Setup

1. Build / install the extension (see *Build* below).
2. Open the project you want to sync in VS Code or Cursor.
3. Add to the workspace's `.vscode/settings.json`:

   ```json
   {
     "rsyncSync.sshHost": "myserver",
     "rsyncSync.remotePath": "/home/deploy/myproject",
     "rsyncSync.syncOnSave": true,
     "rsyncSync.watch": false,
     "rsyncSync.allowPull": true,
     "rsyncSync.respectGitignore": true,
     "rsyncSync.excludes": [".git", "node_modules", ".DS_Store"]
   }
   ```

4. Run **Rsync: Push All to Remote** from the command palette (`Cmd/Ctrl+Shift+P`)
   to perform the first full upload.

## Configuration

| Key | Default | Description |
|---|---|---|
| `rsyncSync.sshHost` | `""` | Host alias from `~/.ssh/config`. **Required.** |
| `rsyncSync.remotePath` | `""` | Absolute remote path to mirror the workspace. **Required.** |
| `rsyncSync.localPath` | `""` | Local root; empty = first workspace folder. |
| `rsyncSync.syncOnSave` | `false` | Push the saved file on every `Cmd/Ctrl+S`. |
| `rsyncSync.watch` | `false` | Watch the workspace and auto-push on changes (incl. deletes). |
| `rsyncSync.allowPull` | `true` | Whether `pull*` commands are enabled. |
| `rsyncSync.deleteOnSync` | `false` | Pass `--delete` on full push/pull. **Destructive.** |
| `rsyncSync.respectGitignore` | `true` | Use `--filter=':- .gitignore'`. |
| `rsyncSync.excludes` | `[".git", "node_modules", ".DS_Store"]` | Additional `--exclude=` patterns. |
| `rsyncSync.extraArgs` | `[]` | Extra args forwarded to rsync (e.g. `["--dry-run"]`). |
| `rsyncSync.rsyncPath` | `"rsync"` | Path to local rsync binary. |
| `rsyncSync.sshConfigPath` | `""` | Override SSH config file (passed to `ssh -F`). |
| `rsyncSync.showStatusBar` | `true` | Show the status-bar item. |

All triggers (`syncOnSave`, `watch`, `allowPull`) are independent — turn on
only what you want.

## Commands

- **Rsync: Push All to Remote** — full workspace → remote.
- **Rsync: Pull All from Remote** — remote → full workspace.
- **Rsync: Push Current File**
- **Rsync: Pull Current File from Remote**
- **Rsync: Toggle Watch Mode**
- **Rsync: Toggle Sync on Save**
- **Rsync: Show Output** — open the log channel.

The two file commands also appear in the editor and Explorer right-click menus.

## How it works

The extension calls `rsync` via `child_process.spawn` with an argv array
(no shell, no string interpolation), e.g.:

```
rsync -az --info=stats2,progress2 --human-readable \
  --filter=:- .gitignore --exclude=.git --exclude=node_modules \
  -e "ssh" \
  /Users/me/proj/src/app.ts  myserver:/home/deploy/myproject/src/app.ts
```

Same-path operations are queued serially; different paths run in parallel.

## Build

```bash
npm install
npm run compile     # tsc -> out/
# Press F5 in this folder to launch an Extension Development Host.
```

To produce a `.vsix` you can install in VS Code/Cursor:

```bash
npx vsce package
# then in Cursor / VS Code: "Extensions: Install from VSIX..."
```

## Safety notes

- `--delete` (`deleteOnSync: true`, or pull-all with deletes) **removes files at
  the destination that don't exist at the source**. Pull-all asks for confirmation.
- The extension never stores credentials. SSH auth is whatever your
  `ssh <host>` already does.
- `extraArgs` is a good place to put `--dry-run` while testing.

## License

MIT
