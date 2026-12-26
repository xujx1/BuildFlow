"""No network, credentials or installed workspaces. All releases exist under a temporary root."""
from pathlib import Path
import json
import os
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'client'))
import installer as package


class Installation(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.tmp = Path(temp.name).resolve()
        self.project = self.tmp/'project with spaces'
        self.project.mkdir()
        self.base = self.project/'.buildflow'
        self.feed = self.tmp/'offline feed'
        self.env = {'HOME': str(self.tmp), 'PATH': os.environ['PATH'], 'CODEX_THREAD_ID': 'synthetic-install-test'}

    def launch(self, *args, check=True):
        return subprocess.run([str(self.base/'run'), '--project', 'Sample', *args], cwd=self.tmp,
                              check=check, env=self.env, capture_output=True, text=True)

    def test_project_start_update_and_rollback(self):
        (self.project/'notes').write_text('keep')
        package.pack(self.feed, '1.9.9')
        package.install(self.project, self.feed)
        self.assertIn('应用知识库', (self.base/'application.md').read_text())
        prior = (self.base/'current').resolve()
        self.assertTrue((prior/'client/engine.py').is_file())
        self.assertFalse((prior/'.local').exists())
        self.assertFalse((prior/'.git').exists())
        self.assertFalse((prior/'client/relay.py').exists())
        self.assertFalse((prior/'client/engine.py').stat().st_mode & 0o222)
        for key in package.SKILLS:
            link = self.project/'.agents/skills'/key
            self.assertTrue(link.is_symlink())
            self.assertTrue((link/'SKILL.md').is_file())
        self.assertTrue((prior/package.NODE/'LICENSE').is_file())
        subprocess.run(['node', '-e', 'if(!require("playwright-core").chromium) process.exit(1)'],
                       check=True, cwd=prior, env=self.env)
        start = self.launch('start', '--skill', 'buildflow', '--goal', 'Synthetic sample dashboard')
        status = json.loads(start.stdout)
        self.assertEqual(status['stage'], 0)
        self.assertEqual(status['handbook']['version'], 1)
        self.assertTrue((self.project/'.local/handbook-c.md').is_file())
        self.assertEqual(status['reason'], 'review')
        self.assertTrue((self.project/status['draft']).is_file())
        self.assertFalse((self.tmp/'.local').exists())
        self.assertFalse((prior/'.local').exists())
        with self.assertRaises(ValueError):
            package.pack(self.feed, '1.9.9')
        package.pack(self.feed, '1.10.0')
        self.assertEqual(package.manage(self.project, 'status')[1]['version'], '1.9.9')
        self.launch('status', status['run'])
        self.assertEqual(package.manage(self.project, 'status')[1]['version'], '1.10.0')
        self.assertEqual(package.manage(self.project, 'rollback')[1], {'version': '1.9.9', 'automatic': False})
        self.launch('status', status['run'])
        self.assertEqual((self.base/'current').resolve(), prior)
        self.assertEqual(package.manage(self.project, 'update')[1], {'version': '1.10.0', 'automatic': True})
        self.feed.rename(self.tmp/'detached')
        self.assertIn('verified local release', self.launch('status', status['run']).stderr)
        self.assertNotEqual(self.launch('--root', str(self.tmp), '--help', check=False).returncode, 0)
        self.assertEqual((self.project/'notes').read_text(), 'keep')

    def test_tamper_and_conflicts(self):
        package.pack(self.feed, '2.0.0')
        folder = self.project/'.agents/skills'
        folder.mkdir(parents=True)
        conflict = folder/'buildflow-code'
        conflict.write_text('existing')
        with self.assertRaises(ValueError):
            package.install(self.project, self.feed)
        self.assertFalse(self.base.exists())
        self.assertEqual(conflict.read_text(), 'existing')
        conflict.unlink()
        package.install(self.project, self.feed)
        with self.assertRaises(ValueError):
            package.install(self.project, self.feed)
        prior = (self.base/'current').resolve()
        package.pack(self.feed, '2.0.1')
        candidate = next(self.feed.glob('v2.0.1-*'))
        changed = candidate/'client/engine.py'
        changed.chmod(0o600)
        changed.write_text('raise RuntimeError("must not run")')
        self.assertIn('verified local release', self.launch('--help').stderr)
        self.assertEqual((self.base/'current').resolve(), prior)
        with self.assertRaises(ValueError):
            package.manage(self.project, 'update')
        (candidate/'client').chmod(0o700)
        changed.unlink()
        changed.symlink_to(prior/'client/engine.py')
        with self.assertRaises(ValueError):
            package.manage(self.project, 'update')
        installed = prior/'client/engine.py'
        installed.chmod(0o600)
        installed.write_text('print("tampered")')
        failure = self.launch('--help', check=False)
        self.assertNotEqual(failure.returncode, 0)
        self.assertNotIn('tampered', failure.stdout)

    def test_invalid_feed_paths(self):
        for value in ['../1.0.0', '01.02.03', 'v1.0.0', '1.2']:
            with self.assertRaises(ValueError):
                package.pack(self.feed, value)
        self.feed.mkdir(mode=0o700)
        self.feed.chmod(0o777)
        with self.assertRaises(ValueError):
            package.install(self.project, self.feed)
        self.feed.chmod(0o700)
        (self.project/'.agents').symlink_to(self.feed)
        with self.assertRaises(ValueError):
            package.install(self.project, self.feed)
        self.assertFalse((self.feed/'skills').exists())
        self.assertFalse(self.base.exists())
