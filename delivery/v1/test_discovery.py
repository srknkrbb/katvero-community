import json,secrets,sqlite3,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from discovery import catalog,receiver,secrets_store

class Discovery(unittest.TestCase):
    def setUp(self):
        self.customer=dict(id='lab',networks=['10.251.240.0/24'])
        self.row=dict(ip='10.251.240.2',port=9443,approved=True,site='primary',device='sample',kind='linux',profile='p',ca='',bearer=secrets.token_hex(24))
        self.doc=dict(customer='lab',services=[self.row])
    def test_scope(self):
        self.assertFalse(receiver.allowed('10.251.241.2',self.customer['networks']))
        for bad in (dict(approved=False),dict(ip='10.251.241.2'),dict(ip='10.251.240.255')):
            self.assertEqual({},catalog.registry(dict(self.doc,services=[dict(self.row,**bad)]),self.customer))
        with self.assertRaises(ValueError):catalog.registry(dict(self.doc,customer='other'),self.customer)
    @patch('discovery.catalog.ssl.create_default_context')
    def test_repeat_and_rotation(self,ctx):
        state=dict(customer=self.customer,keys={})
        def discover():catalog.process(state,dict(action='discover',catalog=self.doc),'operator')
        discover()
        record=next(iter(state['services'].values()))
        record['status']='verified'
        discover()
        self.assertEqual(len(state['services']),1)
        self.assertEqual(record['status'],'verified')
        self.row['bearer']=secrets.token_hex(24)
        discover()
        self.assertEqual(next(iter(state['services'].values()))['status'],'pending')
        self.doc['services'].append(self.row)
        with self.assertRaises(ValueError):discover()
    @patch('discovery.secrets_store.access')
    @patch('discovery.secrets_store.api')
    def test_redaction(self,api,access):
        with tempfile.TemporaryDirectory() as tmp:
            item=dict(keys=dict(service=self.row['bearer']))
            secrets_store.save(Path(tmp),dict(current=item,previous=item.copy()))
            self.assertNotIn(self.row['bearer'].encode(),(Path(tmp)/'catalog.sqlite').read_bytes())
            api.side_effect=RuntimeError()
            with self.assertRaises(RuntimeError):secrets_store.load(Path(tmp))
