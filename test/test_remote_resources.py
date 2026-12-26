"""Separate products and accounts with synthetic, disconnected Langfuse responses."""
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'client'))
import resources as r
import rubrics


def sample(stage, product):
    def skill(name, files, version):
        return dict(name=name, version=version,
                    files=[dict(path=key, content=value) for key, value in files.items()])

    root = r.root_files(product)
    name, definition, template = r.reviewed_stage(stage, product)
    root['SKILL.md'] += '\nRemote root ' + product
    rubric = rubrics.backup(stage, product)
    rubric['weights'] = [10, 20, 30, 40]
    return (
        skill(r.root_name(product), root, 3),
        skill(name, {'SKILL.md': definition + '\nRemote stage ' + product}, 5),
        dict(name=name, version=7, type='text', prompt='Remote prompt ' + product + ' ' + template),
        dict(name=rubrics.rubric_name(stage, product), version=9, type='text', prompt=json.dumps(rubric)),
    )


class ProductResources(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.db = self.folder / 'resources.sqlite'
        self.service = Mock(namespace='synthetic-account-a')
        self.service.stage_resources.side_effect = sample

    def test_distinct_skills_templates_rubrics_and_products(self):
        for product, other in [('b', 'c'), ('c', 'b')]:
            root = r.root_files(product)
            self.assertNotIn('--product ' + other, root['SKILL.md'])
            for stage in range(9):
                with self.subTest(stage=stage, product=product):
                    name, skill, template = r.reviewed_stage(stage, product)
                    self.assertIn('name: ' + name + '\n', skill)
                    self.assertNotEqual(template, r.reviewed_stage(stage, other)[2])
                    result = r.resolve(self.folder, 'one', stage, self.service, product=product)
                    self.assertEqual(result['source'], 'langfuse')
                    self.assertEqual(result['rubric']['product'], product)
                    self.assertIn('Remote root ' + product, result['root_skill'])
                    self.assertIn('Remote stage ' + product, result['skill'])
                    self.assertIn('Remote prompt ' + product, result['prompt'])
                    self.assertEqual(result['rubric']['weights'], [10, 20, 30, 40])
                    self.assertEqual([result[key + '_version'] for key in ('root', 'skill', 'prompt', 'rubric')],
                                     [3, 5, 7, 9])
        self.assertEqual(self.service.stage_resources.call_count, 18)
        for product in ('B', '', None, 'b/../c'):
            with self.assertRaises(ValueError):
                r.resolve(self.folder, 'one', 1, self.service, product=product)

    def test_remote_first_and_pinned_offline_read(self):
        cloud = sample(2, 'b')
        self.service.stage_resources.side_effect = None
        self.service.stage_resources.return_value = cloud
        with patch.object(r, 'skill_files', side_effect=AssertionError('No backup on a remote hit')):
            one = r.resolve(self.folder, 'one', 2, self.service, 'sensitive-goal', 'sensitive-decision', 'b')
            self.service.stage_resources.assert_called_once_with(2, 'b')
            cloud[2].update(prompt='next prompt', version=8)
            two = r.resolve(self.folder, 'two', 2, self.service, product='b')
            self.assertEqual(two['prompt'], 'next prompt')
            restored = r.resolve(self.folder, 'one', 2, product='b', fetch=False, expected_digest=one['digest'])
            self.assertEqual(restored['source'], 'langfuse')
            self.assertTrue(restored['locked'])
            self.assertEqual(restored['prompt_version'], 7)
            self.assertNotIn('sensitive-goal', restored['prompt'])
            self.assertNotIn(b'sensitive-', self.db.read_bytes())
            with self.assertRaises(ValueError):
                r.resolve(self.folder, 'two', 2, product='b', fetch=False, expected_digest=one['digest'])
            self.service.namespace = 'synthetic-account-b'
            with self.assertRaises(ValueError):
                r.resolve(self.folder, 'one', 2, self.service, product='b', fetch=False,
                          expected_digest=one['digest'])

    def test_product_and_account_scoped_fallback(self):
        one = r.resolve(self.folder, 'one', 1, self.service, product='b')
        self.service.stage_resources.side_effect = TimeoutError()
        cached = r.resolve(self.folder, 'two', 1, self.service, product='b')
        self.assertEqual(cached['source'], 'cache')
        self.assertEqual(cached['digest'], one['digest'])
        self.assertEqual(cached['root_skill'], one['root_skill'])
        self.assertEqual(cached['rubric'], one['rubric'])
        self.assertEqual(r.resolve(self.folder, 'one', 1, self.service, product='c')['source'], 'local')
        self.assertEqual(r.resolve(self.folder, 'one', 1, product='b')['source'], 'local')
        self.service.namespace = 'synthetic-account-b'
        result = r.resolve(self.folder, 'one', 1, self.service, product='b')
        self.assertEqual(result['source'], 'local')
        self.assertNotIn('Remote', result['prompt'])
        self.assertEqual(result['rubric'], rubrics.backup(1, 'b'))

    def test_reject_mixed_partial_or_unsafe_remote_sets(self):
        for i in range(4):
            cloud = list(sample(3, 'b'))
            cloud[i] = sample(3, 'c')[i]
            self.service.stage_resources.side_effect = None
            self.service.stage_resources.return_value = cloud
            result = r.resolve(self.folder, str(i), 3, self.service, product='b')
            self.assertEqual(result['source'], 'local')
            self.assertNotIn('Remote', result['skill'])
        for i in range(4):
            cloud = sample(3, 'b')
            if i == 0:
                cloud[0]['files'][1]['path'] = '../outside'
            elif i == 1:
                cloud[1]['files'][0]['content'] = r.reviewed_stage(3, 'c')[1]
            elif i == 2:
                cloud[2]['version'] = True
            else:
                cloud[3]['prompt'] = json.dumps(rubrics.backup(3, 'c'))
            self.service.stage_resources.return_value = cloud
            self.assertEqual(r.resolve(self.folder, 'x' + str(i), 3, self.service, product='b')['source'], 'local')

    def test_legacy_data_ignored_and_integrity_enforced(self):
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("CREATE TABLE pins AS SELECT 'untyped' AS digest")
            db.execute("CREATE TABLE cache AS SELECT 'legacy' AS content")
        r.resolve(self.folder, 'one', 4, self.service)
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("UPDATE product_cache SET content='{}'")
            db.execute("UPDATE product_pins SET digest='corrupt'")
            self.assertEqual(db.execute('SELECT * FROM pins').fetchone(), ('untyped',))
            self.assertEqual(db.execute('SELECT * FROM cache').fetchone(), ('legacy',))
        with self.assertRaises(ValueError):
            r.resolve(self.folder, 'one', 4, self.service)
        fallback = r.resolve(self.folder, 'two', 4, self.service, fetch=False)
        self.assertEqual(fallback['source'], 'local')
        self.service.stage_resources.assert_called_once_with(4, 'c')

    def test_same_product_and_connection_keep_project_data_separate(self):
        def snapshot(project, run='same-run'):
            return r.resolve(self.folder, run, 1, self.service, product='b', project=project)

        first = snapshot('ProjectOne')
        # Same run ID, product, stage, connection and even identical content must use
        # different slots. The Langfuse API receives no private project names.
        second = snapshot('ProjectTwo')
        self.assertNotEqual(first['digest'], second['digest'])
        self.assertEqual(self.service.stage_resources.call_count, 2)
        self.service.stage_resources.assert_called_with(1, 'b')
        edited = sample(1, 'b')
        edited[2]['prompt'] = 'Latest approved remote template'
        self.service.stage_resources.side_effect = None
        self.service.stage_resources.return_value = edited
        third = snapshot('ProjectOne', 'next-run')
        self.service.stage_resources.side_effect = TimeoutError()
        cached = snapshot('ProjectOne', 'after-disconnect')
        self.assertEqual(cached['source'], 'cache')
        self.assertEqual(cached['digest'], third['digest'])
        other = snapshot('ProjectTwo', 'after-disconnect')
        self.assertEqual(other['digest'], second['digest'])
        self.assertNotIn(edited[2]['prompt'], other['prompt'])
        self.assertEqual(snapshot('ProjectThree')['source'], 'local')
        self.assertEqual(snapshot('projectone')['source'], 'local')
        self.assertEqual(snapshot('ProjectOne')['digest'], first['digest'])
        self.assertNotIn(b'ProjectOne', self.db.read_bytes())
        for connection in (None, self.service):
            with self.assertRaises(ValueError):
                r.resolve(self.folder, 'same-run', 1, connection, product='b', project='ProjectTwo',
                          fetch=False, expected_digest=first['digest'])
        offline = r.resolve(self.folder, 'same-run', 1, product='b', project='ProjectOne',
                            fetch=False, expected_digest=first['digest'])
        self.assertEqual(offline['digest'], first['digest'])

    def test_invalid_project_stops_before_reading_templates(self):
        for invalid in ('', '../unsafe', 'a'*57, 'Project\n', None, 1):
            with self.subTest(project=invalid), self.assertRaises(ValueError):
                r.resolve(self.folder, 'one', 1, self.service, project=invalid)
        self.service.stage_resources.assert_not_called()
        self.assertFalse(self.db.exists())

    def test_legacy_namespace_only_for_original_workspace(self):
        old = r.resolve(self.folder, 'same', 2, self.service, project='BuildFlow')
        with closing(sqlite3.connect(self.db)) as db:
            namespace, raw = db.execute('SELECT namespace,content FROM product_pins').fetchone()
            self.assertEqual(namespace, r._digest('langfuse', self.service.namespace))
            self.assertEqual(old['digest'], r._digest(2, 'c', namespace, raw))
        read = r.resolve(self.folder, 'same', 2, project='BuildFlow', fetch=False,
                         expected_digest=old['digest'])
        self.assertEqual(read['digest'], old['digest'])
        self.service.stage_resources.side_effect = TimeoutError()
        other = r.resolve(self.folder, 'same', 2, self.service, project='buildflow')
        self.assertEqual(other['source'], 'local')
        for project, snapshot in [('BuildFlow', other), ('buildflow', old)]:
            with self.assertRaises(ValueError):
                r.resolve(self.folder, 'same', 2, project=project, fetch=False, expected_digest=snapshot['digest'])
