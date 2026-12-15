"""Downloads one model in its own process, so that stopping a download really stops it.

A download in a thread cannot be interrupted, so LocalModelManager starts this as a
child process and ends the process to cancel. In the packaged app the child is the
backend binary itself (start_backend.py hands it here); in dev it is
`python -m backend.model_download_worker`.

    --download-model=<repo> --result=<json path> [--cache-dir=<dir>] [--parent-pid=<pid>]

On failure it writes {"type", "message", "errno"} to the result file and exits 1.
"""

import json
import os
import sys
import threading
import time

PARENT_CHECK_SECONDS = 2.0


def parse_args(argv):
    args = {}
    for arg in argv:
        if arg.startswith("--") and "=" in arg:
            key, value = arg[2:].split("=", 1)
            args[key] = value
    return args


def _exit_when_parent_dies(parent_pid):
    """If the backend quits or crashes, stop downloading instead of carrying on alone."""

    def watch():
        while True:
            time.sleep(PARENT_CHECK_SECONDS)
            if os.getppid() != parent_pid:
                os._exit(1)

    threading.Thread(target=watch, name="escribolt-download-parent-watch", daemon=True).start()


def write_result(path, error):
    if not path:
        return
    try:
        with open(path, "w", encoding="utf-8") as handle:
            json.dump({
                "type": type(error).__name__,
                "message": str(error),
                "errno": getattr(error, "errno", None),
            }, handle)
    except OSError:
        pass


def main(argv, snapshot_download=None):
    args = parse_args(argv)
    repo = args.get("download-model", "").strip()
    if not repo:
        print("[download-worker] --download-model is required", file=sys.stderr)
        return 2
    if args.get("parent-pid", "").isdigit():
        _exit_when_parent_dies(int(args["parent-pid"]))

    from backend.local_models import DOWNLOAD_PATTERNS

    try:
        if snapshot_download is None:
            from huggingface_hub import snapshot_download
        kwargs = {"allow_patterns": list(DOWNLOAD_PATTERNS)}
        if args.get("cache-dir"):
            kwargs["cache_dir"] = args["cache-dir"]
        snapshot_download(repo, **kwargs)
    except BaseException as error:  # reported to the parent through the result file
        print(f"[download-worker] {repo}: {type(error).__name__}: {error}", file=sys.stderr)
        write_result(args.get("result"), error)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
