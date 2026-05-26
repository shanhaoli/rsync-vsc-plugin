import * as vscode from 'vscode';
import { Logger } from './logger';
import { StatusBar } from './statusBar';
import { SyncManager } from './syncManager';
import { SECTION, readConfig, updateWorkspace } from './config';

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

  // Commands
  context.subscriptions.push(
    vscode.commands.registerCommand('rsyncSync.pushAll', () => syncManager.pushAll()),
    vscode.commands.registerCommand('rsyncSync.pullAll', () => syncManager.pullAll()),
    vscode.commands.registerCommand('rsyncSync.pushFile', (uri?: vscode.Uri) => withCurrentUri(uri, (u) => syncManager.pushFile(u))),
    vscode.commands.registerCommand('rsyncSync.pullFile', (uri?: vscode.Uri) => withCurrentUri(uri, (u) => syncManager.pullFile(u))),
    vscode.commands.registerCommand('rsyncSync.toggleWatch', () => toggleBoolean('watch')),
    vscode.commands.registerCommand('rsyncSync.toggleSyncOnSave', () => toggleBoolean('syncOnSave')),
    vscode.commands.registerCommand('rsyncSync.showLog', () => logger.show()),
  );

  // React to configuration changes (re-install listeners, refresh status bar).
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(SECTION)) syncManager.applyConfig();
    }),
  );

  syncManager.applyConfig();
  logger.info('Rsync Sync activated');
}

export function deactivate(): void {
  // Subscriptions handle disposal.
}

function withCurrentUri(uri: vscode.Uri | undefined, run: (u: vscode.Uri) => Promise<void>): Thenable<void> | void {
  const target = uri ?? vscode.window.activeTextEditor?.document.uri;
  if (!target) {
    vscode.window.showWarningMessage('Rsync: no file selected.');
    return;
  }
  if (target.scheme !== 'file') {
    vscode.window.showWarningMessage('Rsync: only local files are supported.');
    return;
  }
  return run(target);
}

async function toggleBoolean(key: 'watch' | 'syncOnSave'): Promise<void> {
  const cfg = readConfig();
  const next = !cfg[key];
  await updateWorkspace(key, next);
  vscode.window.showInformationMessage(`Rsync: ${key} = ${next}`);
}
