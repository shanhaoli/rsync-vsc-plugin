import * as vscode from 'vscode';

export class Logger {
  private channel: vscode.OutputChannel;

  constructor(name = 'Rsync Sync') {
    this.channel = vscode.window.createOutputChannel(name);
  }

  info(msg: string): void {
    this.channel.appendLine(`[info] ${this.ts()} ${msg}`);
  }

  warn(msg: string): void {
    this.channel.appendLine(`[warn] ${this.ts()} ${msg}`);
  }

  error(msg: string): void {
    this.channel.appendLine(`[error] ${this.ts()} ${msg}`);
  }

  /** Append raw bytes from rsync stdout/stderr without timestamps. */
  raw(chunk: string): void {
    this.channel.append(chunk);
  }

  show(preserveFocus = true): void {
    this.channel.show(preserveFocus);
  }

  dispose(): void {
    this.channel.dispose();
  }

  private ts(): string {
    return new Date().toISOString().split('T')[1].replace('Z', '');
  }
}
