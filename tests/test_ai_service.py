import importlib.util
import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('summary_service', Path(__file__).resolve().parents[1] / 'ai/summary_service.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class Fake(BaseHTTPRequestHandler):
    def log_message(self, *args): pass
    def do_GET(self):
        assert self.path == '/v1/models'
        self.send_response(200); self.end_headers()
        self.wfile.write(b'{"data":[{"id":"test-model"}]}')
    def do_POST(self):
        body=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        assert self.path == '/v1/chat/completions'
        assert body['model'] == 'test-model'
        assert self.headers['Authorization'] == 'Bearer secret-test'
        content=json.dumps(dict.fromkeys(m.FIELDS,'真实讨论测试'),ensure_ascii=False)
        self.send_response(200); self.end_headers()
        self.wfile.write(json.dumps({'choices':[{'message':{'content':content}}]}).encode())

class Integration(unittest.TestCase):
    def test_provider_flow(self):
        server=ThreadingHTTPServer(('127.0.0.1',0),Fake)
        threading.Thread(target=server.serve_forever,daemon=True).start()
        try:
            config=m.save_config({'base_url':f'http://127.0.0.1:{server.server_port}/v1','api_key':'secret-test','model':'test-model'})
            self.assertNotIn('api_key',config)
            self.assertTrue(config['has_key'])
            self.assertEqual(m.upstream(m.config_snapshot(),'/models')['data'][0]['id'],'test-model')
            result=m.generate_summary({'cards':[],'comments':[]})
            self.assertEqual(result['summary'],'真实讨论测试')
            self.assertIn('test-model',result['source'])
            self.assertIn('演示',m.generate_summary({'cards':[],'comments':[]},True)['source'])
            with patch.object(m,'upstream',side_effect=ValueError('HTTP 401')):
                with self.assertRaisesRegex(ValueError,'401'):
                    m.generate_summary({'cards':[],'comments':[]})
            m.save_config({'base_url':'https://example.com/v1','model':'other'})
            self.assertFalse(m.public_config()['has_key'])
        finally:
            server.shutdown();server.server_close()
    def test_browser_api_end_to_end(self):
        from functools import partial
        from urllib.request import Request, urlopen
        provider=ThreadingHTTPServer(('127.0.0.1',0),Fake)
        app=ThreadingHTTPServer(('127.0.0.1',0),partial(m.Handler,directory=str(m.ROOT/'frontend')))
        for server in (provider,app):
            threading.Thread(target=server.serve_forever,daemon=True).start()
        def post(path,data):
            req=Request(f'http://127.0.0.1:{app.server_port}/api/ai/'+path,
                data=json.dumps(data).encode(),headers={'Content-Type':'application/json','Origin':'http://127.0.0.1:5500'})
            with urlopen(req) as response:
                return json.load(response)
        try:
            saved=post('config',{'base_url':f'http://127.0.0.1:{provider.server_port}/v1','api_key':'secret-test','model':'test-model','protocol':'chat_completions'})
            self.assertTrue(saved['has_key'])
            self.assertNotIn('api_key',saved)
            self.assertEqual(post('models',{})['models'],['test-model'])
            self.assertTrue(post('test',{})['ok'])
            result=post('summary',{'room':{'id':'123456','cards':[{'text':'完成接口联调','votes':[]}],'comments':[]},'summary_type':'task','custom_prompt':'提取待办'})
            self.assertEqual(result['summary'],'真实讨论测试')
        finally:
            for server in (provider,app):
                server.shutdown();server.server_close()

    def test_responses_summary(self):
        m.save_config({'base_url':'https://example.com/v1/responses','api_key':'private-key','model':'gpt-6.1-sol','protocol':'responses'})
        room={'name':'发布讨论','cards':[{'text':'先完成联调','author':'成员 C','votes':['a','a']}],
              'comments':[{'text':'负责人尚未确认','author':'成员 C'}], 'members':[{'id':'a','name':'成员 A'}]}
        content=json.dumps(dict.fromkeys(m.FIELDS,'根据当前讨论总结'),ensure_ascii=False)
        response={'status':'completed','output':[{'type':'reasoning'}, {'type':'message','content':[{'type':'output_text','text':content}]}]}
        with patch.object(m,'upstream',return_value=response) as call:
            result=m.generate_summary(room,summary_type="network",custom_prompt="列出未决问题",experiment={"source":"本地演示"})
            config,path,payload=call.call_args.args
            self.assertEqual(path,'/responses')
            self.assertEqual(config['base_url'],'https://example.com/v1')
            self.assertNotIn('messages',payload)
            discussion=json.loads(payload['input'])
            self.assertEqual(discussion['卡片'][0]['票数'],1)
            self.assertEqual(discussion['用户总结要求'],'列出未决问题')
            self.assertEqual(discussion['网络实验']['source'],'本地演示')
            self.assertIn('负责人',payload['instructions'])
            self.assertEqual(result['summary'],'根据当前讨论总结')
        with patch.object(m,'upstream',return_value={'output':[]}):
            with self.assertRaisesRegex(ValueError,'未返回文本'):
                m.generate_summary(room)
        with self.assertRaises(ValueError):
            m.save_config({'base_url':'https://example.com/v1','protocol':'invalid'})

    def test_live_server_cors(self):
        from functools import partial
        from urllib.request import Request, urlopen
        from urllib.error import HTTPError
        server=ThreadingHTTPServer(('127.0.0.1',0),partial(m.Handler,directory=str(m.ROOT/'frontend')))
        threading.Thread(target=server.serve_forever,daemon=True).start()
        url=f'http://127.0.0.1:{server.server_port}/api/ai/config'
        try:
            for method in ('GET','OPTIONS'):
                with urlopen(Request(url,method=method,headers={'Origin':'http://127.0.0.1:5500'})) as response:
                    self.assertEqual(response.headers['Access-Control-Allow-Origin'],'http://127.0.0.1:5500')
            with self.assertRaises(HTTPError) as error:
                urlopen(Request(url,method='OPTIONS',headers={'Origin':'https://example.com'}))
            self.assertEqual(error.exception.code,403)
            error.exception.close()
        finally:
            server.shutdown();server.server_close()

    def test_reject_insecure_remote(self):
        with self.assertRaises(ValueError):m.save_config({'base_url':'http://example.com/v1'})

if __name__=='__main__':unittest.main()
