"""Only invoked by the locked Lighthouse service manager. Default to a dry run."""
import os
from pathlib import Path
import re
import shutil
import sys


def rotation(root, backups):
    current = (root / "current").resolve(strict=True)
    if current.parent != root or not (current / "dams").is_file():
        raise ValueError("Invalid current release")
    protected = {current, (root / "previous").resolve()}
    releases = [p for p in root.iterdir() if re.fullmatch(r"[0-9a-f]{40}-[A-Za-z0-9]{6}", p.name)
                and not p.is_symlink() and p.is_dir() and (p / "version.env").is_file()]
    archives = [p for p in backups.iterdir() if re.fullmatch(r"dams-\d+\.sqlite\.age", p.name)
                and not p.is_symlink() and p.is_file() and p.stat().st_size > 0]
    # Protect current and previous even if a rollback made either older than the cutoff.
    for items, keep in ((releases, 5), (archives, 14)):
        for item in sorted(items, key=lambda f: f.stat().st_mtime_ns, reverse=True)[keep:]:
            if item not in protected:
                yield item


if __name__ == "__main__":
    root = Path(os.environ["DAMS_INSTALL"]).resolve(strict=True)
    backups = Path(os.environ["DAMS_BACKUP_DIR"]).resolve(strict=True)
    print("Free MiB:", shutil.disk_usage(root).free // (1024 * 1024))
    for path in rotation(root, backups):
        if sys.argv[1:] == ["prune"]:
            if path.parent == root:
                shutil.rmtree(path)
            else:
                path.unlink()
            print("Removed", path.name)
        else:
            print("Would remove", path.name)
