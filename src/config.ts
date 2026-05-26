import * as vscode from 'vscode';

export interface RsyncConfig {
  sshHost: string;
  remotePath: string;
  localPath: string;
  syncOnSave: boolean;
  watch: boolean;
  allowPull: boolean;
  deleteOnSync: boolean;
  respectGitignore: boolean;
  excludes: string[];
  extraArgs: string[];
  rsyncPath: string;
  sshConfigPath: string;
  showStatusBar: boolean;
}

export const SECTION = 'rsyncSync';

/**
 * Read merged config. When `scope` is provided, VS Code merges
 * Folder > Workspace > User settings per-key (Folder wins).
 * When omitted, only Workspace and User are merged.
 */
export function readConfig(scope?: vscode.Uri): RsyncConfig {
  const c = vscode.workspace.getConfiguration(SECTION, scope);
  return {
    sshHost: (c.get<string>('sshHost') ?? '').trim(),
    remotePath: (c.get<string>('remotePath') ?? '').trim(),
    localPath: (c.get<string>('localPath') ?? '').trim(),
    syncOnSave: c.get<boolean>('syncOnSave') ?? false,
    watch: c.get<boolean>('watch') ?? false,
    allowPull: c.get<boolean>('allowPull') ?? true,
    deleteOnSync: c.get<boolean>('deleteOnSync') ?? false,
    respectGitignore: c.get<boolean>('respectGitignore') ?? true,
    excludes: c.get<string[]>('excludes') ?? [],
    extraArgs: c.get<string[]>('extraArgs') ?? [],
    rsyncPath: (c.get<string>('rsyncPath') ?? 'rsync').trim() || 'rsync',
    sshConfigPath: (c.get<string>('sshConfigPath') ?? '').trim(),
    showStatusBar: c.get<boolean>('showStatusBar') ?? true,
  };
}

export interface ValidationError {
  reason: string;
}

export function validate(cfg: RsyncConfig): ValidationError | null {
  if (!cfg.sshHost) {
    return { reason: 'rsyncSync.sshHost is empty. Set it to an SSH host alias from ~/.ssh/config.' };
  }
  if (!cfg.remotePath) {
    return { reason: 'rsyncSync.remotePath is empty. Set it to the absolute path on the remote host.' };
  }
  return null;
}

/**
 * Resolve the local root for a URI:
 *   1. Folder-scoped `localPath` setting if non-empty.
 *   2. The workspace folder that contains the URI.
 *   3. The first workspace folder (no URI given).
 */
export function resolveLocalRoot(scope?: vscode.Uri): string | undefined {
  const cfg = readConfig(scope);
  if (cfg.localPath) return cfg.localPath;
  if (scope) {
    const f = vscode.workspace.getWorkspaceFolder(scope);
    if (f) return f.uri.fsPath;
  }
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

/** Update a configuration key in the chosen scope. */
export async function updateConfig<K extends keyof RsyncConfig>(
  key: K,
  value: RsyncConfig[K],
  target: vscode.ConfigurationTarget,
  scope?: vscode.Uri,
): Promise<void> {
  const c = vscode.workspace.getConfiguration(SECTION, scope);
  await c.update(key as string, value, target);
}
