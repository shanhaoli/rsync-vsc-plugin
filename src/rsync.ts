import { spawn } from 'child_process';
import { Logger } from './logger';
import { RsyncConfig } from './config';

export type Direction = 'push' | 'pull';

export interface BuildArgsInput {
  cfg: RsyncConfig;
  direction: Direction;
  /** Local absolute path. For full sync of a directory, end with '/'. */
  localPath: string;
  /** Remote path relative to cfg.remotePath root. Same trailing-slash semantics as localPath. */
  remoteRelPath: string;
  /** Whether this is a full directory sync (enables --delete if configured). */
  isFullSync: boolean;
  /** If true, ensure the final remote path ends with '/' (rsync "contents of dir"). */
  appendRemoteSlash?: boolean;
  /** Override for --dry-run etc. */
  extraArgs?: string[];
}

/** Build the rsync argv array. Never returns a shell string — caller uses spawn(argv). */
export function buildArgs(input: BuildArgsInput): string[] {
  const { cfg, direction, localPath, remoteRelPath, isFullSync } = input;

  // -a archive, -z compress, -v verbose, --stats summary at end.
  // Avoid --info=... and --human-readable: they're rsync 3.1+ and macOS ships
  // openrsync / rsync 2.6.9 by default which rejects them.
  const args: string[] = ['-avz', '--stats'];

  if (cfg.respectGitignore) {
    // Honor .gitignore at every level. Files explicitly excluded by .gitignore won't be sent.
    args.push('--filter=:- .gitignore');
  }

  for (const pat of cfg.excludes) {
    if (pat) args.push(`--exclude=${pat}`);
  }

  if (isFullSync && cfg.deleteOnSync) {
    args.push('--delete');
  }

  // SSH transport. Use array form for -e so spawn receives a single argv token.
  // -o RemoteCommand=none: override any RemoteCommand set in ~/.ssh/config for
  //   this host (rsync supplies its own --server command; the two conflict and
  //   ssh aborts with "Cannot execute command-line and remote command.").
  // -T: disable pseudo-terminal allocation; rsync drives stdio directly.
  const sshParts = ['ssh', '-o', 'RemoteCommand=none', '-T'];
  if (cfg.sshConfigPath) {
    sshParts.push('-F', cfg.sshConfigPath);
  }
  args.push('-e', sshParts.join(' '));

  if (input.extraArgs && input.extraArgs.length) args.push(...input.extraArgs);
  if (cfg.extraArgs.length) args.push(...cfg.extraArgs);

  // remoteRelPath is ALWAYS relative to cfg.remotePath. A trailing '/' on the
  // last segment is preserved so rsync mirrors directory contents (not the dir).
  // Local absolute paths must never appear here — that would mean the caller
  // bypassed remote-root scoping and would risk syncing to the remote's '/'.
  let remoteFull = joinRemote(cfg.remotePath, remoteRelPath);
  if (input.appendRemoteSlash && !remoteFull.endsWith('/')) remoteFull += '/';
  const remoteSpec = `${cfg.sshHost}:${remoteFull}`;

  if (direction === 'push') {
    args.push(localPath, remoteSpec);
  } else {
    args.push(remoteSpec, localPath);
  }

  return args;
}

/**
 * Join the remote root and a relative subpath. `rel` is treated as relative
 * even when it starts with '/' (a leading slash is stripped), so a malformed
 * caller can never escape `root` and target the remote filesystem root.
 * Trailing slashes on `rel` are preserved (rsync directory-contents semantics).
 */
export function joinRemote(root: string, rel: string): string {
  if (!rel) return root;
  const cleanRoot = root.replace(/\/+$/, '');
  const cleanRel = rel.replace(/^\/+/, '');
  if (!cleanRel) return cleanRoot + '/'; // rel was just '/', meaning "contents of root"
  return `${cleanRoot}/${cleanRel}`;
}

export interface RunResult {
  code: number;
  argv: string[];
}

/** Spawn rsync, stream stdio to logger, resolve with exit code. Rejects on spawn error. */
export function runRsync(
  rsyncPath: string,
  argv: string[],
  logger: Logger,
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    logger.info(`$ ${rsyncPath} ${argv.map(quoteForLog).join(' ')}`);
    const child = spawn(rsyncPath, argv, { stdio: ['ignore', 'pipe', 'pipe'] });

    child.stdout.on('data', (b: Buffer) => logger.raw(b.toString()));
    child.stderr.on('data', (b: Buffer) => logger.raw(b.toString()));

    child.on('error', (err) => {
      logger.error(`failed to spawn rsync: ${err.message}`);
      reject(err);
    });
    child.on('close', (code) => {
      const rc = code ?? -1;
      if (rc === 0) {
        logger.info('rsync exited 0');
      } else {
        logger.error(`rsync exited ${rc}`);
      }
      resolve({ code: rc, argv });
    });
  });
}

/** Quote an argv token for human-readable logging only. */
function quoteForLog(s: string): string {
  if (/^[A-Za-z0-9_\-./:=@]+$/.test(s)) return s;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}
