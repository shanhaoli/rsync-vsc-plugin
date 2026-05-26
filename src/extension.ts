import * as vscode from 'vscode';
import { Logger } from './logger';
import { StatusBar } from './statusBar';
import { SyncManager } from './syncManager';
import { SECTION, readConfig, updateConfig } from './config';

let logger: Logger;
let statusBar: StatusBar;
let syncManager: SyncManager;

export function activate(context: vscode.ExtensionContext): void {
  logger = new Logger();
  statusBar = new StatusBar();
  syncManager = new SyncManager(logger, statusBar);

  context.subscriptions.push(
    { dispose: () => logger.dispose() },
    { dispose: () => statusBar.dispose() },
    { dispose: () => syncManager.dispose() },
  );

  // Generic push/pull — auto-detects file vs directory.
  context.subscriptions.push(
    vscode.commands.registerCommand('rsyncSync.push', (uri?: vscode.Uri) =>
      withTargetUri(uri, (u) => syncManager.pushPath(u))),
    vscode.commands.registerCommand('rsyncSync.pull', (uri?: vscode.Uri) =>
      withTargetUri(uri, (u) => syncManager.pullPath(u))),

    // Backward-compatible aliases.
    vscode.commands.registerCommand('rsyncSync.pushFile', (uri?: vscode.Uri) =>
      withTargetUri(uri, (u) => syncManager.pushPath(u))),
    vscode.commands.registerCommand('rsyncSync.pullFile', (uri?: vscode.Uri) =>
      withTargetUri(uri, (u) => syncManager.pullPath(u))),

    vscode.commands.registerCommand('rsyncSync.pushAll', () => syncManager.pushAll()),
    vscode.commands.registerCommand('rsyncSync.pullAll', () => syncManager.pullAll()),
    vscode.commands.registerCommand('rsyncSync.toggleWatch', () => toggleBoolean('watch')),
    vscode.commands.registerCommand('rsyncSync.toggleSyncOnSave', () => toggleBoolean('syncOnSave')),
    vscode.commands.registerCommand('rsyncSync.showLog', () => logger.show()),
  );

  // React to configuration & workspace folder changes.
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(SECTION)) syncManager.applyConfig();
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => syncManager.applyConfig()),
  );

  syncManager.applyConfig();
  logger.info('Rsync Sync activated');
}

export function deactivate(): void {
  // Subscriptions handle disposal.
}

function withTargetUri(uri: vscode.Uri | undefined, run: (u: vscode.Uri) => Promise<void>): Thenable<void> | void {
  const target = uri ?? vscode.window.activeTextEditor?.document.uri;
  if (!target) {
    vscode.window.showWarningMessage(vscode.l10n.t('Rsync: no file or folder selected.'));
    return;
  }
  if (target.scheme !== 'file') {
    vscode.window.showWarningMessage(vscode.l10n.t('Rsync: only local files are supported.'));
    return;
  }
  return run(target);
}

/** Toggle a boolean setting at the most specific available scope. */
async function toggleBoolean(key: 'watch' | 'syncOnSave'): Promise<void> {
  const editorUri = vscode.window.activeTextEditor?.document.uri;
  const folder = editorUri ? vscode.workspace.getWorkspaceFolder(editorUri) : undefined;
  const target = folder
    ? vscode.ConfigurationTarget.WorkspaceFolder
    : (vscode.workspace.workspaceFolders?.length
      ? vscode.ConfigurationTarget.Workspace
      : vscode.ConfigurationTarget.Global);

  const scope = folder?.uri ?? editorUri;
  const cur = readConfig(scope)[key];
  const next = !cur;
  await updateConfig(key, next, target, scope);
  vscode.window.showInformationMessage(vscode.l10n.t('Rsync: {0} = {1}', key, String(next)));
}
