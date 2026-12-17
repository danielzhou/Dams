"""Check orchestration and CLI without network, production data or model access."""
import sys
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import verify
from retention import rotation


class VerificationTest(unittest.TestCase):
    def invoke(self, stage, fail, extra):
        invoked = []

        def check(name, config):
            invoked.append(name)
            return (1 if name == fail else 0), name, None

        with (tempfile.TemporaryDirectory() as directory,
                patch.object(verify, "evidence_dir", return_value=Path(directory)),
                patch.object(verify, "structure", return_value=(0, "")),
                patch.object(verify, "os_depth", return_value=False),
                patch.object(verify, "redact", side_effect=lambda s: s),
                patch.object(verify, "revision", return_value={}),
                patch.object(verify, "check", side_effect=check),
                patch.object(sys, "argv", ["verify", "--stage", stage, "--feature", "project-versions", "--check", extra])):
            with patch("builtins.print"):
                result = verify.main()
            self.assertTrue((Path(directory) / "preflight.log").exists())
        return result, invoked

    def test_installed_cli_forwards_only_supported_commands(self):
        import subprocess
        library = Path(__file__).with_name("lighthouse-config.sh").resolve()
        with tempfile.TemporaryDirectory() as temp:
            home=Path(temp)
            manager=home / ".local/share/dams/ops/scripts/deploy-lighthouse.sh"
            manager.parent.mkdir(parents=True)
            manager.write_text('echo "test $*"')
            env={"HOME":temp,"PATH":os.environ["PATH"]}
            subprocess.run(["bash","-ec",'source "$1"; dams_install_cli',"test",library],
                           env=env,check=True)
            cli=home/".local/bin/dams"
            for action in ("status","logs","start","stop","restart","retention"):
                proc=subprocess.run([cli,action],env=env,capture_output=True,text=True,check=True)
                self.assertEqual(proc.stdout.strip(),"test "+action)
            self.assertNotEqual(subprocess.run([cli,"deploy"],env=env,capture_output=True).returncode,0)

    def test_rotation_preserves_active_and_previous(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            backup = root / "backup"
            backup.mkdir()
            for i in range(9):
                release = root / ("a"*40 + "-" + str(i).zfill(6))
                release.mkdir()
                (release / "version.env").write_text("release")
                (release / "dams").write_text("fixture")
                if i < 2:
                    (root / ("current", "previous")[i]).symlink_to(release)
            for i in range(17):
                (backup / f"dams-{i}.sqlite.age").write_bytes(b"fixture")
            planned = list(rotation(root, backup))
            self.assertNotIn((root / "current").resolve(), planned)
            self.assertNotIn((root / "previous").resolve(), planned)
            self.assertEqual(len([p for p in planned if p.parent == backup]), 3)

    def test_stage_always_includes_required_checks(self):
        self.assertEqual(self.invoke("P5", None, "structure"), (0, ["lint", "test"]))

    def test_failed_check_blocks_paid_e2e(self):
        self.assertEqual(self.invoke("P6", "integration", "test"), (1, ["test", "integration", "smoke"]))


if __name__ == "__main__":
    unittest.main()
