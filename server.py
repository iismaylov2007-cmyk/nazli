#!/usr/bin/env python3
"""Сайт для подготовки к экзаменам. Запуск: python server.py  (нужен только Python 3.9+)."""
import hashlib
import hmac
import json
import mimetypes
import os
import re
import threading
import time
import traceback
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, urlparse

import docx_parser as dp

BASE = os.path.dirname(os.path.abspath(__file__))


def load_env():
    path = os.path.join(BASE, '.env')
    if not os.path.exists(path):
        return
    with open(path, encoding='utf-8') as f:
        for line in f:
            m = re.match(r'^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$', line)
            if not m:
                continue
            k, v = m.group(1), m.group(2)
            if len(v) >= 2 and v[0] == v[-1] and v[0] in '"\'':
                v = v[1:-1]
            os.environ.setdefault(k, v)


load_env()

PORT = int(os.environ.get('PORT', '8000'))
HOST = os.environ.get('HOST', '0.0.0.0')
PASSWORD = os.environ.get('CREATOR_PASSWORD', 'ghrdmbd')
SECRET = os.environ.get('TOKEN_SECRET', 'exam-portal-default-secret')
API_KEY = os.environ.get('GEMINI_API_KEY', '').strip()
MODEL = os.environ.get('GEMINI_MODEL', 'gemini-3.5-flash-lite').strip()
FALLBACK_MODELS = [m.strip() for m in os.environ.get('GEMINI_FALLBACK_MODELS', 'gemini-2.5-flash-lite,gemini-2.5-flash').split(',') if m.strip()]
DATA_DIR = os.environ.get('DATA_DIR', os.path.join(BASE, 'data'))
TESTS_DIR = os.path.join(DATA_DIR, 'tests')
PUBLIC = os.path.join(BASE, 'public')
MAX_BODY = 150 * 1024 * 1024
os.makedirs(TESTS_DIR, exist_ok=True)

TOKEN = hmac.new(SECRET.encode(), PASSWORD.encode(), hashlib.sha256).hexdigest()
LOCK = threading.Lock()
META_CACHE = {}
AI_STATE = {'endpoint': None}
RATE = {}

SYSTEM_PROMPT = """Ты — строгий экзаменатор университета.

Я буду записывать ответы на экзаменационные билеты.

Твои обязанности:

1. Внимательно читать мой ответ до конца.
2. Проверять фактическую правильность написанного.
3. Отмечать пропущенные важные определения, даты, имена и термины.
4. Не требовать дословного воспроизведения эталонного ответа, если смысл передан правильно.
5. Не засчитывать неправильные утверждения только потому, что остальная часть ответа верна.
6. После завершения ответа выставлять оценку от 0 до 10.
7. Объяснять, что именно я упустил и что нужно исправить.

Будь строгим и объективным. Не завышай оценки ради поддержки.

Технические правила этой системы:
- Тебе передаются вопросы, эталонные ответы преподавателя и письменные ответы студента.
- Эталонный ответ — ориентир для проверки фактов. Если эталон не указан, опирайся на свои знания предмета.
- Пустой ответ или ответ не по теме вопроса — 0 баллов.
- Оценивай каждый вопрос отдельно, целым числом от 0 до 10.
- Пиши на языке вопроса (по умолчанию — на русском), конкретно и по делу.
- Возвращай строго JSON по заданной схеме."""

GRADE_SCHEMA = {
    'type': 'OBJECT',
    'properties': {
        'results': {'type': 'ARRAY', 'items': {'type': 'OBJECT', 'properties': {
            'index': {'type': 'INTEGER'},
            'score': {'type': 'NUMBER'},
            'verdict': {'type': 'STRING'},
            'correct': {'type': 'ARRAY', 'items': {'type': 'STRING'}},
            'mistakes': {'type': 'ARRAY', 'items': {'type': 'STRING'}},
            'missed': {'type': 'ARRAY', 'items': {'type': 'STRING'}},
            'study': {'type': 'ARRAY', 'items': {'type': 'STRING'}},
        }, 'required': ['index', 'score', 'verdict', 'correct', 'mistakes', 'missed', 'study']}},
        'overall': {'type': 'STRING'},
    },
    'required': ['results', 'overall'],
}


class ApiError(Exception):
    def __init__(self, code, msg):
        super().__init__(msg)
        self.code, self.msg = code, msg


# ---------------------------------------------------------------------------
# Хранилище
# ---------------------------------------------------------------------------
def test_path(tid):
    if not isinstance(tid, str) or not re.fullmatch(r'[a-z0-9]{6,32}', tid):
        return None
    return os.path.join(TESTS_DIR, tid + '.json')


def read_test(tid):
    p = test_path(tid)
    if not p or not os.path.exists(p):
        return None
    with open(p, encoding='utf-8') as f:
        return json.load(f)


def write_test(t):
    p = test_path(t['id'])
    with LOCK:
        tmp = p + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump(t, f, ensure_ascii=False)
        os.replace(tmp, p)


def make_meta(t):
    qs = t.get('questions', [])
    tickets = sorted({q.get('ticket') or 0 for q in qs} - {0}) if t['type'] == 'open' and t.get('hasTickets') else []
    return {'id': t['id'], 'name': t['name'], 'type': t['type'], 'closedMode': t.get('closedMode'),
            'hasTickets': bool(t.get('hasTickets')), 'questionCount': len(qs), 'ticketCount': len(tickets),
            'points': t.get('points'), 'updatedAt': t.get('updatedAt', 0)}


def list_meta():
    out = []
    for fn in os.listdir(TESTS_DIR):
        if not fn.endswith('.json'):
            continue
        p = os.path.join(TESTS_DIR, fn)
        try:
            mt = os.path.getmtime(p)
            c = META_CACHE.get(fn)
            if not c or c[0] != mt:
                with open(p, encoding='utf-8') as f:
                    c = (mt, make_meta(json.load(f)))
                META_CACHE[fn] = c
            out.append(c[1])
        except Exception:
            traceback.print_exc()
    out.sort(key=lambda m: m['name'].lower())
    return out


def _s(v, n=20000):
    return ('' if v is None else str(v))[:n]


def _int(v, d, lo, hi):
    try:
        return max(lo, min(hi, int(v)))
    except (TypeError, ValueError):
        return d


def _num(v, d, lo, hi):
    try:
        x = float(v)
        return max(lo, min(hi, round(x, 2)))
    except (TypeError, ValueError):
        return d


def _imgs(a):
    if not isinstance(a, list):
        return []
    return [s for s in a if isinstance(s, str) and re.match(r'^data:image/[a-z0-9.+-]+;base64,', s, re.I)][:12]


def normalize_test(b, existing=None):
    if not isinstance(b, dict):
        raise ApiError(400, 'Некорректные данные')
    typ = 'open' if b.get('type') == 'open' else 'closed'
    now = int(time.time() * 1000)
    t = {'id': existing['id'] if existing else dp.uid(), 'name': _s(b.get('name'), 200).strip() or 'Без названия',
         'type': typ, 'createdAt': existing.get('createdAt', now) if existing else now, 'updatedAt': now}
    qs_in = b.get('questions') if isinstance(b.get('questions'), list) else []
    qs = []
    if typ == 'closed':
        t['closedMode'] = 'bold' if b.get('closedMode') == 'bold' else 'A'
        t['nOpts'] = _int(b.get('nOpts'), 5, 2, 10)
        t['points'] = _num(b.get('points'), 1, 0.1, 100)
        for q in qs_in:
            if not isinstance(q, dict):
                continue
            opts = [_s(o, 5000) for o in (q.get('options') or []) if isinstance(o, (str, int, float))][:12]
            text = _s(q.get('text')).strip()
            if not text and not opts:
                continue
            qs.append({'id': _s(q.get('id'), 20) or dp.uid(), 'text': text, 'images': _imgs(q.get('images')),
                       'options': opts, 'correct': _int(q.get('correct'), 0, 0, max(0, len(opts) - 1))})
    else:
        t['hasTickets'] = bool(b.get('hasTickets'))
        t['perTicket'] = _int(b.get('perTicket'), 5, 1, 20)
        t['qDetect'] = b.get('qDetect') if b.get('qDetect') in ('auto', 'numbered', 'bold', 'list') else 'auto'
        t['points'] = _num(b.get('points'), 10, 0.1, 100)
        for q in qs_in:
            if not isinstance(q, dict):
                continue
            text = _s(q.get('text')).strip()
            if not text and not q.get('images'):
                continue
            qs.append({'id': _s(q.get('id'), 20) or dp.uid(), 'text': text, 'images': _imgs(q.get('images')),
                       'answer': _s(q.get('answer'), 50000).strip(), 'answerImages': _imgs(q.get('answerImages')),
                       'ticket': _int(q.get('ticket'), 1, 0, 9999) if t['hasTickets'] else 0})
    seen = set()
    for q in qs:
        while q['id'] in seen:
            q['id'] = dp.uid()
        seen.add(q['id'])
    t['questions'] = qs
    return t


# ---------------------------------------------------------------------------
# ИИ-проверка
# ---------------------------------------------------------------------------
def call_gemini(payload):
    if not API_KEY:
        raise ApiError(500, 'На сервере не задан GEMINI_API_KEY (файл .env)')
    models = [MODEL] + [m for m in FALLBACK_MODELS if m != MODEL]
    endpoints = [AI_STATE['endpoint']] if AI_STATE['endpoint'] else ['gl', 'vertex']
    body = json.dumps(payload).encode('utf-8')
    errors = []
    for m in models:
        for ep in endpoints:
            if ep == 'gl':
                url = 'https://generativelanguage.googleapis.com/v1beta/models/%s:generateContent' % m
            else:
                url = 'https://aiplatform.googleapis.com/v1/publishers/google/models/%s:generateContent' % m
            req = urllib.request.Request(url + '?key=' + quote(API_KEY), data=body, method='POST',
                                         headers={'Content-Type': 'application/json'})
            try:
                with urllib.request.urlopen(req, timeout=180) as r:
                    j = json.loads(r.read().decode('utf-8'))
                parts = j['candidates'][0]['content']['parts']
                text = ''.join(p.get('text', '') for p in parts if not p.get('thought'))
                AI_STATE['endpoint'] = ep
                return text, m
            except urllib.error.HTTPError as e:
                msg = e.read().decode('utf-8', 'replace')[:500]
                errors.append('%s/%s: HTTP %s %s' % (ep, m, e.code, msg))
            except Exception as e:  # noqa
                errors.append('%s/%s: %s' % (ep, m, e))
            print('[AI]', errors[-1])
    raise ApiError(502, 'ИИ временно недоступен. Подробности: ' + (errors[-1] if errors else ''))


def _inline(src):
    m = re.match(r'^data:(image/(?:png|jpeg|gif|webp));base64,(.+)$', src, re.S)
    if not m or len(m.group(2)) > 5_000_000:
        return None
    return {'inlineData': {'mimeType': m.group(1), 'data': m.group(2)}}


def grade(t, items):
    parts = [{'text': (
        'Предмет: %s\nКоличество вопросов: %d.\n'
        'Для каждого вопроса верни объект: index (номер вопроса ниже), score (целое 0–10), '
        'verdict (2–4 предложения — общая оценка ответа), correct (что сказано верно), '
        'mistakes (фактические ошибки и неверные утверждения), missed (пропущенные важные определения, даты, '
        'имена, термины), study (что конкретно подучить). В overall — общий вывод и рекомендации.\n'
    ) % (t['name'], len(items))}]
    for i, (q, ans) in enumerate(items, 1):
        parts.append({'text': '\n=== Вопрос %d ===\n%s\n' % (i, q['text'])})
        for src in q.get('images', [])[:3]:
            p = _inline(src)
            if p:
                parts.append(p)
        parts.append({'text': '\nЭталонный ответ (для экзаменатора):\n%s\n\nОтвет студента:\n%s\n' % (
            q.get('answer') or '(эталон не указан — оценивай по своим знаниям)', ans.strip() or '(ответ не дан)')})
    payload = {
        'systemInstruction': {'parts': [{'text': SYSTEM_PROMPT}]},
        'contents': [{'role': 'user', 'parts': parts}],
        'generationConfig': {'temperature': 0.2, 'responseMimeType': 'application/json',
                             'responseSchema': GRADE_SCHEMA},
    }
    text, model = call_gemini(payload)
    text = re.sub(r'^\s*```(?:json)?|```\s*$', '', text.strip())
    try:
        data = json.loads(text)
    except Exception:
        raise ApiError(502, 'ИИ вернул неожиданный ответ, попробуйте ещё раз')
    res_list = data.get('results') or []
    pts = float(t.get('points') or 10)
    out, total = [], 0.0
    for i, (q, ans) in enumerate(items, 1):
        r = next((x for x in res_list if isinstance(x, dict) and x.get('index') == i), None)
        if r is None and len(res_list) >= i and isinstance(res_list[i - 1], dict):
            r = res_list[i - 1]
        r = r or {}
        score = _int(round(float(r.get('score') or 0)), 0, 0, 10) if isinstance(r.get('score'), (int, float)) else 0
        if not ans.strip():
            score = 0
        p = round(score / 10 * pts, 1)
        total += p
        lst = lambda k: [str(s) for s in (r.get(k) or []) if str(s).strip()][:15]
        out.append({'qid': q['id'], 'score': score, 'points': p, 'maxPoints': pts,
                    'verdict': str(r.get('verdict') or ('Ответ не дан.' if not ans.strip() else '')),
                    'correct': lst('correct'), 'mistakes': lst('mistakes'), 'missed': lst('missed'),
                    'study': lst('study')})
    return {'results': out, 'overall': str(data.get('overall') or ''), 'total': round(total, 1),
            'max': round(pts * len(items), 1), 'model': model}


def rate_ok(ip, limit=40, window=600):
    now = time.time()
    arr = [x for x in RATE.get(ip, []) if now - x < window]
    if len(arr) >= limit:
        RATE[ip] = arr
        return False
    arr.append(now)
    RATE[ip] = arr
    return True


# ---------------------------------------------------------------------------
# HTTP
# ---------------------------------------------------------------------------
STATIC_TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
                '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
                '.ico': 'image/x-icon', '.json': 'application/json'}


class Handler(BaseHTTPRequestHandler):
    server_version = 'ExamPortal/1.0'
    protocol_version = 'HTTP/1.1'

    def log_message(self, fmt, *args):
        if '/api/' in (self.path or ''):
            print('%s %s' % (self.address_string(), fmt % args))

    def send_json(self, code, obj):
        data = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.dispatch('GET')

    def do_HEAD(self):
        self.dispatch('GET')

    def do_POST(self):
        self.dispatch('POST')

    def do_PUT(self):
        self.dispatch('PUT')

    def do_DELETE(self):
        self.dispatch('DELETE')

    def dispatch(self, method):
        self.raw = b''
        try:
            n = int(self.headers.get('Content-Length') or 0)
            if n > MAX_BODY:
                self.close_connection = True
                raise ApiError(413, 'Слишком большой запрос')
            if n:
                self.raw = self.rfile.read(n)
            u = urlparse(self.path)
            if u.path.startswith('/api/'):
                self.api(method, u.path, parse_qs(u.query))
            elif method == 'GET':
                self.static(u.path)
            else:
                raise ApiError(405, 'Метод не поддерживается')
        except ApiError as e:
            self.send_json(e.code, {'error': e.msg})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:  # noqa
            traceback.print_exc()
            try:
                self.send_json(500, {'error': 'Ошибка сервера: %s' % e})
            except Exception:
                pass

    def body_json(self):
        try:
            return json.loads(self.raw.decode('utf-8') or '{}')
        except Exception:
            raise ApiError(400, 'Некорректный JSON')

    def require_auth(self):
        if not hmac.compare_digest(self.headers.get('Authorization', ''), 'Bearer ' + TOKEN):
            raise ApiError(401, 'Нужно войти в режим создателя')

    def static(self, path):
        if path in ('', '/'):
            path = '/index.html'
        full = os.path.realpath(os.path.join(PUBLIC, path.lstrip('/')))
        if not full.startswith(os.path.realpath(PUBLIC)) or not os.path.isfile(full):
            full = os.path.join(PUBLIC, 'index.html')
        ext = os.path.splitext(full)[1].lower()
        ctype = STATIC_TYPES.get(ext) or mimetypes.guess_type(full)[0] or 'application/octet-stream'
        with open(full, 'rb') as f:
            data = f.read()
        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-cache')
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(data)

    def api(self, method, path, query):
        parts = [p for p in path.split('/') if p][1:]  # без 'api'
        q1 = lambda k, d=None: (query.get(k) or [d])[0]

        if parts == ['login'] and method == 'POST':
            pw = str(self.body_json().get('password', ''))
            if hmac.compare_digest(hashlib.sha256(pw.encode()).digest(), hashlib.sha256(PASSWORD.encode()).digest()):
                return self.send_json(200, {'token': TOKEN})
            time.sleep(0.5)
            raise ApiError(401, 'Неверный пароль')

        if parts == ['check']:
            self.require_auth()
            return self.send_json(200, {'ok': True})

        if parts == ['tests'] and method == 'GET':
            return self.send_json(200, list_meta())

        if parts == ['tests'] and method == 'POST':
            self.require_auth()
            t = normalize_test(self.body_json())
            write_test(t)
            return self.send_json(200, make_meta(t))

        if len(parts) == 2 and parts[0] == 'tests':
            tid = parts[1]
            if method == 'GET':
                t = read_test(tid)
                if not t:
                    raise ApiError(404, 'Тест не найден')
                return self.send_json(200, t)
            self.require_auth()
            existing = read_test(tid)
            if not existing:
                raise ApiError(404, 'Тест не найден')
            if method == 'PUT':
                t = normalize_test(self.body_json(), existing)
                write_test(t)
                return self.send_json(200, make_meta(t))
            if method == 'DELETE':
                with LOCK:
                    os.remove(test_path(tid))
                return self.send_json(200, {'ok': True})

        if parts == ['parse'] and method == 'POST':
            self.require_auth()
            if not self.raw:
                raise ApiError(400, 'Файл не получен')
            try:
                lines = dp.docx_lines(self.raw)
            except ValueError as e:
                raise ApiError(400, str(e))
            except Exception as e:  # noqa
                traceback.print_exc()
                raise ApiError(400, 'Не удалось прочитать документ: %s' % e)
            if q1('type') == 'open':
                qs, from_headers = dp.parse_open(lines, has_tickets=q1('hasTickets', '1') == '1',
                                                 per_ticket=_int(q1('perTicket'), 5, 1, 20),
                                                 q_detect=q1('qDetect', 'auto'))
                return self.send_json(200, {'questions': qs, 'ticketsFromHeaders': from_headers,
                                            'lineCount': len(lines)})
            qs = dp.parse_closed(lines, mode='bold' if q1('mode') == 'bold' else 'A',
                                 n_opts=_int(q1('nOpts'), 5, 2, 10))
            return self.send_json(200, {'questions': qs, 'lineCount': len(lines)})

        if parts == ['grade'] and method == 'POST':
            ip = self.headers.get('X-Forwarded-For', '').split(',')[0].strip() or self.client_address[0]
            if not rate_ok(ip):
                raise ApiError(429, 'Слишком много проверок подряд. Подождите несколько минут.')
            b = self.body_json()
            t = read_test(str(b.get('testId', '')))
            if not t or t['type'] != 'open':
                raise ApiError(404, 'Экзамен не найден')
            by_id = {q['id']: q for q in t['questions']}
            items = []
            for it in (b.get('items') or [])[:10]:
                q = by_id.get(str(it.get('qid', '')))
                if q:
                    items.append((q, _s(it.get('answer'), 10000)))
            if not items:
                raise ApiError(400, 'Нет ответов для проверки')
            return self.send_json(200, grade(t, items))

        raise ApiError(404, 'Не найдено')


def main():
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    srv.daemon_threads = True
    print('Сайт запущен: http://localhost:%d   (Ctrl+C — остановить)' % PORT)
    if not API_KEY:
        print('ВНИМАНИЕ: GEMINI_API_KEY не задан — ИИ-проверка работать не будет.')
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
