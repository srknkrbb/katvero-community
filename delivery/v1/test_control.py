"""Offline control plane invariants. Never use credentials from the environment."""
import json
from pathlib import Path
import secrets
import unittest
from unittest.mock import patch
import control as c


class Control(unittest.TestCase):
    def setUp(self):
        self.example=json.loads(Path(__file__).with_name('integrations.example.json').read_text())['integrations']
        self.secret=secrets.token_hex(20)
        self.live=dict(cfg=self.example,linked=[],keys={'smtp':self.secret},org=1,completed=False,external=False)
        c.LIVE=self.live
        c.PREV=None
        c.HISTORY=[]
        c.REV=3

    def test_public(self):
        self.assertNotIn(self.secret,json.dumps(c.public()))
        self.assertEqual(c.public()['stored'],['smtp'])

    def test_no_forward(self):
        for field,value in [('host','other.invalid'),('user','other'),('port',2525)]:
            with self.assertRaises(c.Deny):
                c.prepare(self.live,dict(name='smtp',value=dict(self.example['smtp'],**{field:value})))
        self.assertNotIn('secret',self.live['cfg']['smtp'])

    def test_invalid_request(self):
        for payload in [dict(action='undo',revision=1),dict(action='save',revision=3,name='other'),
                        dict(action='save',revision=3,name='vault',value=self.example['vault'],ca='PRIVATE KEY')]:
            with self.assertRaises(c.Deny):
                c.change(payload,'operator')
        self.assertEqual(c.REV,3)

    def test_failed_test_does_not_write(self):
        with patch.object(c,'probe',side_effect=OSError()),patch.object(c,'project') as project:
            with self.assertRaises(c.Deny):
                c.change(dict(action='save',revision=3,name='smtp',value=self.example['smtp']),'operator')
            project.assert_not_called()
        self.assertEqual(c.REV,3)

    def test_rotation_token_transient(self):
        token=secrets.token_hex(18)
        q=dict(action='test',revision=3,name='vault',value=self.example['vault'],token=token)
        with patch.object(c,'getvault',return_value={}) as get:
            c.change(q,'operator')
            get.assert_called_once()
        self.assertNotIn(token,json.dumps(c.LIVE))

    def test_ldap_external(self):
        with self.assertRaises(c.Deny):
            c.prepare(dict(self.live,external=True),dict(name='ad',value=self.example['ad'],secret=self.secret))

if __name__=='__main__':unittest.main()
