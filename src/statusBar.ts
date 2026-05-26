import * as vscode from 'vscode';

export type SyncState = 'idle' | 'syncing' | 'error' | 'disabled';

export class StatusBar {
  private item: vscode.StatusBarItem;
  private visible = false;

  constructor() {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
    this.item.command = 'rsyncSync.showLog';
  }

  set(state: SyncState, host?: string, detail?: string): void {
    switch (state) {
      case 'idle':
        this.item.text = `$(cloud) rsync${host ? `: ${host}` : ''}`;
        this.item.tooltip = detail ?? 'Rsync Sync — click to show log';
        this.item.backgroundColor = undefined;
        break;
      case 'syncing':
        this.item.text = `$(sync~spin) rsync${host ? `: ${host}` : ''}`;
        this.item.tooltip = detail ?? 'Syncing…';
        this.item.backgroundColor = undefined;
        break;
      case 'error':
        this.item.text = `$(error) rsync`;
        this.item.tooltip = detail ?? 'Last sync failed — click to show log';
        this.item.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
        break;
      case 'disabled':
        this.item.text = `$(circle-slash) rsync`;
        this.item.tooltip = detail ?? 'Rsync Sync — not configured';
        this.item.backgroundColor = undefined;
        break;
    }
  }

  setVisible(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    if (visible) this.item.show();
    else this.item.hide();
  }

  dispose(): void {
    this.item.dispose();
  }
}
