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

export function readConfig(): RsyncConfig {
  const c = vscode.workspace.getConfiguration(SECTION);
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

/** Update a configuration key in workspace settings (creates .vscode/settings.json). */
export async function updateWorkspace<K extends keyof RsyncConfig>(
  key: K,
  value: RsyncConfig[K],
): Promise<void> {
  const c = vscode.workspace.getConfiguration(SECTION);
  await c.update(key as string, value, vscode.ConfigurationTarget.Workspace);
}
