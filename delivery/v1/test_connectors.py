import json,os,sqlite3,tomllib,unittest
from pathlib import Path
from unittest.mock import patch
import connectors as c

class Integrations(unittest.TestCase):
    def setUp(self):
        self.cfg=json.loads(Path('integrations.example.json').read_text())['integrations']
        self.db=sqlite3.connect(':memory:')
    def tearDown(self):self.db.close()
    def test_opt_in(self):
        c.validate({})
        self.assertEqual(c.resolve({}),{})
        c.validate(self.cfg)
        for k,v in [('url','http://example.test'),('table','a.b; DROP TABLE a.b'),('password','forbidden')]:
            with self.assertRaises(ValueError):c.validate({'akvorado':dict(self.cfg['akvorado'],**{k:v})})
    def test_ad_vault(self):
        data={'directory':'test-only','mail':'test-only','clickhouse':'test-only'}
        with patch.dict(os.environ,KATVERO_VAULT_TOKEN='test-only'),patch.object(c,'fetch',return_value={'data':{'data':data}}) as get:
            resolved=c.resolve(self.cfg)
            self.assertEqual(set(resolved),{'ad','smtp','akvorado'})
            self.assertTrue(get.call_args.args[0].endswith('/v1/kv/data/katvero/monitor'))
            del data['directory']
            with self.assertRaises(KeyError):c.resolve(self.cfg)
        ad=tomllib.loads(c.ldap(self.cfg['ad'],resolved['ad'],7,True))['servers'][0]
        self.assertTrue(ad['use_ssl'] and not ad['ssl_skip_verify'])
        self.assertEqual([x['org_role'] for x in ad['group_mappings']],['Admin','Editor','Viewer'])
        self.assertTrue(all(x['org_id']==7 and not x['grafana_admin'] for x in ad['group_mappings']))
    def test_flows(self):
        rows={k:dict(Name=k,instance=k+'.example.test:9100') for k in ['web','db']}
        cards={k:{'Sources':{}} for k in rows}
        r=dict(src='::ffff:192.0.2.10',dst='192.0.2.11',volume='1250',port=1433,proto=6,last_seen=900)
        with patch.object(c,'fetch',return_value={'data':[r]}):
            self.assertEqual(c.flows(self.cfg['akvorado'],'',rows,cards,1000),2)
            self.assertEqual(cards['web']['Edges'][0]['Direction'],'out')
            self.assertEqual(cards['db']['Edges'][0]['Bytes'],1250)
            rows['other']=rows['web']
            self.assertEqual(c.flows(self.cfg['akvorado'],'',rows,cards,1000),0)
    def test_group(self):
        with patch.object(c.smtplib,'SMTP') as factory:
            smtp=factory.return_value.__enter__.return_value
            for eid in ('a','b','a'):
                c.enqueue(self.db,'case',eid,'test','warning','check_port',0,20)
            self.db.commit()
            send=lambda t:c.deliver(self.db,self.cfg['smtp'],'',t)
            self.assertIsNone(send(10))
            self.assertEqual(send(21),'accepted')
            self.assertIsNone(send(22))
            smtp.starttls.assert_called_once()
            smtp.send_message.assert_called_once()
            msg=smtp.send_message.call_args.args[0]
            self.assertIn('2 alarm',msg['Subject'])
            self.assertTrue(msg.get_content().startswith('Katvero AI'))
    def test_suggestion_delivery(self):
        db=self.db
        db.execute("CREATE TABLE inbox(id,body,tip,source,state,due,stamp)")
        db.execute("INSERT INTO inbox VALUES(?,?,?,?,'pending',0,0)",("a"*64,json.dumps(dict(Target="example.test",Severity="warning",Mode="threshold")),"Check availability","Local AI"))
        db.commit()
        with patch.object(c.smtplib,"SMTP") as factory:
            smtp=factory.return_value.__enter__.return_value
            self.assertEqual(c.send_advice(db,self.cfg["smtp"],"",1),"accepted")
            self.assertIsNone(c.send_advice(db,self.cfg["smtp"],"",2))
            smtp.send_message.assert_called_once()
            msg=smtp.send_message.call_args.args[0]
            self.assertIn("Check availability",msg.get_body(("plain",)).get_content())
            self.assertIn("Review Ansible check",msg.get_body(("html",)).get_content())
    def test_failure(self):
        with patch.object(c.smtplib,'SMTP') as factory:
            smtp=factory.return_value.__enter__.return_value
            c.enqueue(self.db,'case','a','test','warning',None,0,20)
            self.db.commit()
            smtp.starttls.side_effect=OSError()
            send=lambda t:c.deliver(self.db,self.cfg['smtp'],'',t)
            self.assertEqual(send(21),'pending')
            smtp.starttls.side_effect=None
            smtp.send_message.side_effect=OSError()
            c.enqueue(self.db,'case','a','test','warning',None,110,20)
            self.db.commit()
            self.assertEqual(send(112),'unknown')
            self.assertIsNone(send(1000))
            smtp.send_message.assert_called_once()

if __name__=='__main__':unittest.main()
