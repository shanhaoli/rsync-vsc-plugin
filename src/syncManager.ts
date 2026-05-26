import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { Logger } from './logger';
import { StatusBar } from './statusBar';
import { RsyncConfig, readConfig, validate, resolveLocalRoot } from './config';
import { buildArgs, runRsync, Direction } from './rsync';

type Op = 'push' | 'pull';
type Kind = 'file' | 'dir';

interface RunOpts {
  cfg: RsyncConfig;
  direction: Direction;
  localPath: string;
  remoteRelPath: string;
  isFullSync: boolean;
  label: string;
  key: string;
  forceDelete?: boolean;
  remoteTrailingSlash?: boolean;
}

export class SyncManager {
  private logger: Logger;
  private statusBar: StatusBar;
  /** Per-path serial queues so the same target can't be rsynced concurrently. */
  private queues = new Map<string, Promise<void>>();
  private saveListener?: vscode.Disposable;
  /** One watcher per workspace folder so each folder's config drives its own sync. */
  private watchers = new Map<string, { watcher: vscode.FileSystemWatcher; disposables: vscode.Disposable[] }>();

  constructor(logger: Logger, statusBar: StatusBar) {
    this.logger = logger;
    this.statusBar = statusBar;
  }

  /** Apply current configuration: install/uninstall save listener and per-folder watchers. */
  applyConfig(): void {
    this.refreshStatusBar();

    // Save listener — single global listener, dispatches by document URI.
    const anySaveOn = this.anyFolderHas('syncOnSave');
    if (anySaveOn) {
      if (!this.saveListener) {
        this.saveListener = vscode.workspace.onDidSaveTextDocument((doc) => {
          if (doc.uri.scheme !== 'file') return;
          const cfg = readConfig(doc.uri);
          if (!cfg.syncOnSave) return;
          this.pushFile(doc.uri).catch(() => {/* logged */});
        });
      }
    } else {
      this.saveListener?.dispose();
      this.saveListener = undefined;
    }

    // Watchers — install per folder if that folder enables `watch`.
    const folders = vscode.workspace.workspaceFolders ?? [];
    const wanted = new Set<string>();
    for (const f of folders) {
      const cfg = readConfig(f.uri);
      if (cfg.watch) wanted.add(f.uri.fsPath);
    }
    // Remove watchers no longer wanted.
    for (const [fsPath, entry] of this.watchers) {
      if (!wanted.has(fsPath)) {
        for (const d of entry.disposables) d.dispose();
        entry.watcher.dispose();
        this.watchers.delete(fsPath);
      }
    }
    // Add new ones.
    for (const f of folders) {
      if (!wanted.has(f.uri.fsPath)) continue;
      if (this.watchers.has(f.uri.fsPath)) continue;
      this.installWatcherForFolder(f);
    }
  }

  private anyFolderHas(key: 'syncOnSave' | 'watch'): boolean {
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (folders.length === 0) return readConfig()[key];
    return folders.some((f) => readConfig(f.uri)[key]);
  }

  private installWatcherForFolder(folder: vscode.WorkspaceFolder): void {
    const pattern = new vscode.RelativePattern(folder, '**/*');
    const watcher = vscode.workspace.createFileSystemWatcher(pattern);
    const disposables: vscode.Disposable[] = [
      watcher.onDidCreate((uri) => this.pushPath(uri).catch(() => {})),
      watcher.onDidChange((uri) => this.pushFile(uri).catch(() => {})),
      watcher.onDidDelete((uri) => this.handleDelete(uri).catch(() => {})),
    ];
    this.watchers.set(folder.uri.fsPath, { watcher, disposables });
  }

  // ---------- Public commands ----------

  /** Push a file or directory based on its kind. */
  async pushPath(uri: vscode.Uri): Promise<void> {
    const kind = await this.classify(uri);
    if (kind === 'dir') return this.pushDir(uri);
    return this.pushFile(uri);
  }

  /** Pull a file or directory based on its (local) kind. */
  async pullPath(uri: vscode.Uri): Promise<void> {
    const kind = await this.classify(uri);
    if (kind === 'dir') return this.pullDir(uri);
    return this.pullFile(uri);
  }

  async pushFile(uri: vscode.Uri): Promise<void> {
    return this.singlePath(uri, 'push', 'file');
  }

  async pullFile(uri: vscode.Uri): Promise<void> {
    return this.singlePath(uri, 'pull', 'file');
  }

  async pushDir(uri: vscode.Uri): Promise<void> {
    return this.singlePath(uri, 'push', 'dir');
  }

  async pullDir(uri: vscode.Uri): Promise<void> {
    return this.singlePath(uri, 'pull', 'dir');
  }

  /** Push every workspace folder in turn. Each folder uses its own scoped config. */
  async pushAll(): Promise<void> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (folders.length === 0) {
      vscode.window.showErrorMessage(vscode.l10n.t('Rsync: no workspace folder open.'));
      return;
    }
    for (const f of folders) await this.fullSync(f, 'push');
  }

  /** Pull every workspace folder in turn. */
  async pullAll(): Promise<void> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (folders.length === 0) {
      vscode.window.showErrorMessage(vscode.l10n.t('Rsync: no workspace folder open.'));
      return;
    }
    for (const f of folders) await this.fullSync(f, 'pull');
  }

  // ---------- Internals ----------

  private async classify(uri: vscode.Uri): Promise<Kind> {
    try {
      const stat = fs.statSync(uri.fsPath);
      return stat.isDirectory() ? 'dir' : 'file';
    } catch {
      return 'file';
    }
  }

  private async singlePath(uri: vscode.Uri, op: Op, kind: Kind): Promise<void> {
    const cfg = readConfig(uri);
    if (op === 'pull' && !cfg.allowPull) {
      vscode.window.showWarningMessage(vscode.l10n.t('Rsync: pull is disabled (rsyncSync.allowPull = false).'));
      return;
    }
    const err = validate(cfg);
    if (err) {
      const msg = vscode.l10n.t('Rsync: {0}', err.reason);
      this.logger.warn(msg);
      vscode.window.showErrorMessage(msg);
      return;
    }
    const root = resolveLocalRoot(uri);
    if (!root) {
      this.logger.warn(`skip ${op}: no workspace folder for ${uri.fsPath}`);
      return;
    }
    const rel = path.relative(root, uri.fsPath);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      this.logger.warn(`skip ${op}: ${uri.fsPath} is outside local root ${root}`);
      return;
    }
    const localPath = kind === 'dir' ? ensureTrailingSlash(uri.fsPath) : uri.fsPath;
    const remoteRel = rel === '' ? '' : rel;
    const label = vscode.l10n.t(
      op === 'push' ? 'push {0}' : 'pull {0}',
      rel || '.',
    );

    await this.runOne({
      cfg,
      direction: op,
      localPath,
      remoteRelPath: remoteRel,
      isFullSync: kind === 'dir',
      label,
      key: `${root}::${rel}`,
      remoteTrailingSlash: kind === 'dir',
    });
  }

  private async fullSync(folder: vscode.WorkspaceFolder, op: Op): Promise<void> {
    const cfg = readConfig(folder.uri);
    if (op === 'pull' && !cfg.allowPull) {
      this.logger.warn(`skip pull all (${folder.name}): allowPull = false`);
      return;
    }
    const err = validate(cfg);
    if (err) {
      this.logger.warn(`skip ${op} all (${folder.name}): ${err.reason}`);
      return;
    }
    if (op === 'pull' && cfg.deleteOnSync) {
      const ok = await vscode.window.showWarningMessage(
        vscode.l10n.t('Pull All for "{0}" with --delete will REMOVE local files that are absent on the remote. Continue?', folder.name),
        { modal: true }, vscode.l10n.t('Continue'),
      );
      if (ok !== vscode.l10n.t('Continue')) return;
    }
    const root = resolveLocalRoot(folder.uri) ?? folder.uri.fsPath;
    const label = vscode.l10n.t(op === 'push' ? 'push all ({0})' : 'pull all ({0})', folder.name);
    await this.runOne({
      cfg,
      direction: op,
      localPath: ensureTrailingSlash(root),
      remoteRelPath: '',
      isFullSync: true,
      label,
      key: `${folder.uri.fsPath}::__all__`,
      remoteTrailingSlash: true,
    });
  }

  /** When a local file/dir is deleted, sync its parent dir with --delete to mirror. */
  private async handleDelete(uri: vscode.Uri): Promise<void> {
    const cfg = readConfig(uri);
    if (validate(cfg)) return;
    const root = resolveLocalRoot(uri);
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
      label: vscode.l10n.t('delete {0}', rel),
      key: `${root}::${parentRel}`,
      forceDelete: true,
      remoteTrailingSlash: true,
    });
  }

  private async runOne(opts: RunOpts): Promise<void> {
    const { cfg, direction, localPath, remoteRelPath, isFullSync, label, key, forceDelete, remoteTrailingSlash } = opts;

    const prev = this.queues.get(key) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(async () => {
      this.statusBar.set('syncing', cfg.sshHost, label);

      const extra: string[] = [];
      if (forceDelete) extra.push('--delete');

      let remoteRel = remoteRelPath;
      if (remoteTrailingSlash) {
        if (remoteRel === '') remoteRel = '/';
        else if (!remoteRel.endsWith('/')) remoteRel = remoteRel + '/';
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
          this.statusBar.set('idle', cfg.sshHost, vscode.l10n.t('last: {0}', label));
        } else {
          const detail = vscode.l10n.t('{0} failed (exit {1})', label, String(result.code));
          this.statusBar.set('error', cfg.sshHost, detail);
          vscode.window.showErrorMessage(
            vscode.l10n.t('Rsync {0} failed (exit {1}). See output for details.', label, String(result.code)),
            vscode.l10n.t('Show Log'),
          ).then((p) => { if (p === vscode.l10n.t('Show Log')) this.logger.show(); });
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        this.statusBar.set('error', cfg.sshHost, msg);
        vscode.window.showErrorMessage(
          vscode.l10n.t('Rsync {0} error: {1}', label, msg),
          vscode.l10n.t('Show Log'),
        ).then((p) => { if (p === vscode.l10n.t('Show Log')) this.logger.show(); });
      }
    });

    this.queues.set(key, next);
    try {
      await next;
    } finally {
      if (this.queues.get(key) === next) this.queues.delete(key);
    }
  }

  private refreshStatusBar(): void {
    // Pick the first folder's config for the status bar (or top-level when no folders).
    const first = vscode.workspace.workspaceFolders?.[0];
    const cfg = readConfig(first?.uri);
    this.statusBar.setVisible(cfg.showStatusBar);
    if (!cfg.sshHost || !cfg.remotePath) {
      this.statusBar.set('disabled', undefined, vscode.l10n.t('Rsync Sync — set sshHost and remotePath'));
    } else {
      this.statusBar.set('idle', cfg.sshHost);
    }
  }

  dispose(): void {
    this.saveListener?.dispose();
    for (const entry of this.watchers.values()) {
      for (const d of entry.disposables) d.dispose();
      entry.watcher.dispose();
    }
    this.watchers.clear();
  }
}

function ensureTrailingSlash(p: string): string {
  return p.endsWith('/') ? p : p + '/';
}
