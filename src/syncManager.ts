import * as vscode from 'vscode';
import * as path from 'path';
import { Logger } from './logger';
import { StatusBar } from './statusBar';
import { RsyncConfig, readConfig, validate } from './config';
import { buildArgs, runRsync, Direction } from './rsync';

export class SyncManager {
  private logger: Logger;
  private statusBar: StatusBar;
  /** Per-path serial queues so the same file can't be rsynced concurrently. */
  private queues = new Map<string, Promise<void>>();
  private saveListener?: vscode.Disposable;
  private watcher?: vscode.FileSystemWatcher;
  private watcherDisposables: vscode.Disposable[] = [];

  constructor(logger: Logger, statusBar: StatusBar) {
    this.logger = logger;
    this.statusBar = statusBar;
  }

  /** Apply current configuration: install/uninstall save listener and watcher. */
  applyConfig(): void {
    const cfg = readConfig();
    this.refreshStatusBar(cfg);

    // Save listener
    if (cfg.syncOnSave) {
      if (!this.saveListener) {
        this.saveListener = vscode.workspace.onDidSaveTextDocument((doc) => {
          if (doc.uri.scheme !== 'file') return;
          this.pushFile(doc.uri).catch(() => {/* logged */});
        });
      }
    } else {
      this.saveListener?.dispose();
      this.saveListener = undefined;
    }

    // Watcher
    if (cfg.watch) {
      if (!this.watcher) this.installWatcher();
    } else {
      this.disposeWatcher();
    }
  }

  private installWatcher(): void {
    const root = this.localRoot();
    if (!root) return;
    const pattern = new vscode.RelativePattern(root, '**/*');
    this.watcher = vscode.workspace.createFileSystemWatcher(pattern);
    this.watcherDisposables.push(
      this.watcher.onDidCreate((uri) => this.pushFile(uri).catch(() => {})),
      this.watcher.onDidChange((uri) => this.pushFile(uri).catch(() => {})),
      this.watcher.onDidDelete((uri) => this.handleDelete(uri).catch(() => {})),
    );
  }

  private disposeWatcher(): void {
    for (const d of this.watcherDisposables) d.dispose();
    this.watcherDisposables = [];
    this.watcher?.dispose();
    this.watcher = undefined;
  }

  /** Push a single file to remote. */
  async pushFile(uri: vscode.Uri): Promise<void> {
    const cfg = readConfig();
    const err = validate(cfg);
    if (err) {
      this.logger.warn(`skip push: ${err.reason}`);
      return;
    }
    const root = this.localRoot();
    if (!root) {
      this.logger.warn('skip push: no workspace folder');
      return;
    }
    const rel = path.relative(root, uri.fsPath);
    if (rel.startsWith('..')) {
      this.logger.warn(`skip push: ${uri.fsPath} is outside local root ${root}`);
      return;
    }
    await this.runOne({
      cfg,
      direction: 'push',
      localPath: uri.fsPath,
      remoteRelPath: rel,
      isFullSync: false,
      label: `push ${rel}`,
      key: rel,
    });
  }

  /** Pull a single file from remote, overwriting local. */
  async pullFile(uri: vscode.Uri): Promise<void> {
    const cfg = readConfig();
    if (!cfg.allowPull) {
      vscode.window.showWarningMessage('Rsync: pull is disabled (rsyncSync.allowPull = false).');
      return;
    }
    const err = validate(cfg);
    if (err) {
      this.logger.warn(`skip pull: ${err.reason}`);
      return;
    }
    const root = this.localRoot();
    if (!root) return;
    const rel = path.relative(root, uri.fsPath);
    if (rel.startsWith('..')) {
      this.logger.warn(`skip pull: ${uri.fsPath} is outside local root ${root}`);
      return;
    }
    await this.runOne({
      cfg,
      direction: 'pull',
      localPath: uri.fsPath,
      remoteRelPath: rel,
      isFullSync: false,
      label: `pull ${rel}`,
      key: rel,
    });
  }

  /** Push the full workspace (directory contents) to remote. */
  async pushAll(): Promise<void> {
    const cfg = readConfig();
    const err = validate(cfg);
    if (err) { vscode.window.showErrorMessage(`Rsync: ${err.reason}`); return; }
    const root = this.localRoot();
    if (!root) { vscode.window.showErrorMessage('Rsync: no workspace folder open.'); return; }
    await this.runOne({
      cfg,
      direction: 'push',
      localPath: ensureTrailingSlash(root),
      remoteRelPath: '',
      isFullSync: true,
      label: 'push all',
      key: '__all__',
    });
  }

  /** Pull the full workspace from remote. */
  async pullAll(): Promise<void> {
    const cfg = readConfig();
    if (!cfg.allowPull) {
      vscode.window.showWarningMessage('Rsync: pull is disabled (rsyncSync.allowPull = false).');
      return;
    }
    const err = validate(cfg);
    if (err) { vscode.window.showErrorMessage(`Rsync: ${err.reason}`); return; }
    const root = this.localRoot();
    if (!root) { vscode.window.showErrorMessage('Rsync: no workspace folder open.'); return; }

    if (cfg.deleteOnSync) {
      const ok = await vscode.window.showWarningMessage(
        'Pull All with --delete will REMOVE local files that are absent on the remote. Continue?',
        { modal: true }, 'Continue',
      );
      if (ok !== 'Continue') return;
    }

    await this.runOne({
      cfg,
      direction: 'pull',
      localPath: ensureTrailingSlash(root),
      // Remote source must end with '/' to copy contents, not the folder itself.
      remoteRelPath: '',
      isFullSync: true,
      label: 'pull all',
      key: '__all__',
      // For pull, we need the remote source to end with '/' too.
      remoteTrailingSlash: true,
    });
  }

  /** When a local file is deleted, sync the parent directory with --delete to mirror. */
  private async handleDelete(uri: vscode.Uri): Promise<void> {
    const cfg = readConfig();
    if (validate(cfg)) return;
    const root = this.localRoot();
    if (!root) return;
    const rel = path.relative(root, uri.fsPath);
    if (rel.startsWith('..')) return;

    const parentRel = path.dirname(rel);
    const localParent = parentRel === '.' ? root : path.join(root, parentRel);
    const remoteRel = parentRel === '.' ? '' : parentRel;

    await this.runOne({
      cfg,
      direction: 'push',
      localPath: ensureTrailingSlash(localParent),
      remoteRelPath: remoteRel,
      isFullSync: false,
      // Force --delete on this single directory regardless of deleteOnSync.
      label: `delete ${rel}`,
      key: parentRel,
      forceDelete: true,
      remoteTrailingSlash: true,
    });
  }

  private async runOne(opts: {
    cfg: RsyncConfig;
    direction: Direction;
    localPath: string;
    remoteRelPath: string;
    isFullSync: boolean;
    label: string;
    key: string;
    forceDelete?: boolean;
    remoteTrailingSlash?: boolean;
  }): Promise<void> {
    const { cfg, direction, localPath, remoteRelPath, isFullSync, label, key, forceDelete, remoteTrailingSlash } = opts;

    const prev = this.queues.get(key) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(async () => {
      this.statusBar.set('syncing', cfg.sshHost, label);

      const extra: string[] = [];
      if (forceDelete) extra.push('--delete');

      let remoteRel = remoteRelPath;
      if (remoteTrailingSlash && remoteRel && !remoteRel.endsWith('/')) {
        remoteRel = remoteRel + '/';
      } else if (remoteTrailingSlash && remoteRel === '') {
        // empty rel + trailing slash means root content — buildArgs will append '/'.
        remoteRel = '/';
      }

      try {
        const argv = buildArgs({
          cfg,
          direction,
          localPath,
          remoteRelPath: remoteRel,
          isFullSync,
          extraArgs: extra,
        });
        const result = await runRsync(cfg.rsyncPath, argv, this.logger);
        if (result.code === 0) {
          this.statusBar.set('idle', cfg.sshHost, `last: ${label}`);
        } else {
          this.statusBar.set('error', cfg.sshHost, `${label} failed (exit ${result.code})`);
          vscode.window.showErrorMessage(`Rsync ${label} failed (exit ${result.code}). See output for details.`, 'Show Log')
            .then((p) => { if (p === 'Show Log') this.logger.show(); });
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        this.statusBar.set('error', cfg.sshHost, msg);
        vscode.window.showErrorMessage(`Rsync ${label} error: ${msg}`, 'Show Log')
          .then((p) => { if (p === 'Show Log') this.logger.show(); });
      }
    });

    this.queues.set(key, next);
    try {
      await next;
    } finally {
      // Drop the entry if it's still the latest, to bound the map size.
      if (this.queues.get(key) === next) this.queues.delete(key);
    }
  }

  private localRoot(): string | undefined {
    const cfg = readConfig();
    if (cfg.localPath) return cfg.localPath;
    const folder = vscode.workspace.workspaceFolders?.[0];
    return folder?.uri.fsPath;
  }

  private refreshStatusBar(cfg: RsyncConfig): void {
    this.statusBar.setVisible(cfg.showStatusBar);
    if (!cfg.sshHost || !cfg.remotePath) {
      this.statusBar.set('disabled', undefined, 'Rsync Sync — set sshHost and remotePath');
    } else {
      this.statusBar.set('idle', cfg.sshHost);
    }
  }

  dispose(): void {
    this.saveListener?.dispose();
    this.disposeWatcher();
  }
}

function ensureTrailingSlash(p: string): string {
  return p.endsWith('/') ? p : p + '/';
}
