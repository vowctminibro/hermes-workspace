#!/usr/bin/env python3
"""
PTY helper for Hermes Workspace terminal.

Spawns a tmux client in a real PTY so the shell process is owned by the
tmux server (independent of the workspace process tree). When the workspace
server dies, tmux keeps running and we can reattach.

  stdin  : data to write to the PTY (keystrokes)
  stdout : data read from the PTY (screen output)
  fd 3   : optional control channel. One command per line:
             RESIZE <cols> <rows>
             QUIT

Usage: python3 pty-helper.py [shell] [cwd] [cols] [rows]

Required env:
  HERMES_TMUX_SESSION  e.g. hermes-tab-<uuid>

Optional env:
  HERMES_TMUX_BIN      path to tmux binary
  HERMES_TMUX_CONF     path to workspace tmux config
  HERMES_TMUX_LABEL    server label (default: hermes)
"""
import sys, os, pty, select, signal, struct, fcntl, termios


def set_winsize(fd, rows, cols):
    s = struct.pack('HHHH', rows, cols, 0, 0)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, s)


def resolve_tmux_bin():
    candidates = [
        os.environ.get('HERMES_TMUX_BIN'),
        '/opt/homebrew/bin/tmux',
        '/usr/local/bin/tmux',
        '/usr/bin/tmux',
    ]
    for c in candidates:
        if c and os.path.exists(c):
            return c
    raise FileNotFoundError('tmux not found; run scripts/install-tmux.sh')


def resolve_tmux_conf():
    explicit = os.environ.get('HERMES_TMUX_CONF')
    if explicit and os.path.exists(explicit):
        return explicit
    here = os.path.dirname(os.path.abspath(__file__))
    candidate = os.path.normpath(
        os.path.join(here, '..', '..', 'scripts', 'tmux.workspace.conf')
    )
    if os.path.exists(candidate):
        return candidate
    raise FileNotFoundError(f'workspace tmux conf not found at {candidate}')


def main():
    default_shell = '/bin/zsh' if sys.platform == 'darwin' else '/bin/bash'
    shell = sys.argv[1] if len(sys.argv) > 1 else os.environ.get('SHELL', default_shell)
    cwd = sys.argv[2] if len(sys.argv) > 2 else os.environ.get('HOME', '/tmp')
    cols = int(sys.argv[3]) if len(sys.argv) > 3 else 80
    rows = int(sys.argv[4]) if len(sys.argv) > 4 else 24

    if cwd.startswith('~'):
        cwd = os.path.expanduser(cwd)

    session_name = os.environ.get('HERMES_TMUX_SESSION')
    if not session_name:
        sys.stderr.write('FATAL: HERMES_TMUX_SESSION not set\n')
        sys.exit(2)

    tmux_bin = resolve_tmux_bin()
    tmux_conf = resolve_tmux_conf()
    tmux_label = os.environ.get('HERMES_TMUX_LABEL', 'hermes')

    master_fd, slave_fd = pty.openpty()
    set_winsize(master_fd, rows, cols)

    pid = os.fork()
    if pid == 0:
        os.setsid()
        os.close(master_fd)

        fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)

        os.dup2(slave_fd, 0)
        os.dup2(slave_fd, 1)
        os.dup2(slave_fd, 2)
        if slave_fd > 2:
            os.close(slave_fd)

        os.chdir(cwd)
        os.environ['TERM'] = 'xterm-256color'
        os.environ['COLORTERM'] = 'truecolor'

        # Attach-or-create the named tmux session, running shell -i inside.
        # `-A` makes new-session idempotent. `-x/-y` size the new window
        # on first create; ignored on attach (size is renegotiated via
        # SIGWINCH on the PTY).
        argv = [
            tmux_bin,
            '-L', tmux_label,
            '-f', tmux_conf,
            'new-session',
            '-A',
            '-s', session_name,
            '-x', str(cols),
            '-y', str(rows),
            shell, '-i',
        ]
        os.execvp(argv[0], argv)
    else:
        os.close(slave_fd)

        import io
        stdin_fd = sys.stdin.fileno()
        stdout_fd = sys.stdout.fileno()

        sys.stdout = io.TextIOWrapper(sys.stdout.buffer, write_through=True)

        ctrl_fd = 3
        try:
            os.fstat(ctrl_fd)
        except OSError:
            ctrl_fd = None
        ctrl_buf = b''

        def apply_ctrl_line(line):
            parts = line.strip().split()
            if not parts:
                return
            if parts[0] == 'RESIZE' and len(parts) == 3:
                try:
                    new_cols = int(parts[1])
                    new_rows = int(parts[2])
                    set_winsize(master_fd, new_rows, new_cols)
                    os.kill(pid, signal.SIGWINCH)
                except Exception:
                    pass
            elif parts[0] == 'QUIT':
                try:
                    os.kill(pid, signal.SIGTERM)
                except Exception:
                    pass

        try:
            while True:
                watch = [master_fd, stdin_fd]
                if ctrl_fd is not None:
                    watch.append(ctrl_fd)
                rlist, _, _ = select.select(watch, [], [], 1.0)

                if master_fd in rlist:
                    try:
                        data = os.read(master_fd, 65536)
                    except OSError:
                        break
                    if not data:
                        break
                    os.write(stdout_fd, data)

                if stdin_fd in rlist:
                    try:
                        data = os.read(stdin_fd, 65536)
                    except OSError:
                        break
                    if not data:
                        break
                    os.write(master_fd, data)

                if ctrl_fd is not None and ctrl_fd in rlist:
                    try:
                        chunk = os.read(ctrl_fd, 4096)
                    except OSError:
                        ctrl_fd = None
                        chunk = b''
                    if chunk == b'' and ctrl_fd is not None:
                        ctrl_fd = None
                    else:
                        ctrl_buf += chunk
                        while b'\n' in ctrl_buf:
                            line, ctrl_buf = ctrl_buf.split(b'\n', 1)
                            apply_ctrl_line(line.decode(errors='ignore'))
        except (IOError, OSError):
            pass
        finally:
            os.close(master_fd)
            try:
                os.kill(pid, signal.SIGTERM)
                os.waitpid(pid, 0)
            except Exception:
                pass


if __name__ == '__main__':
    main()
