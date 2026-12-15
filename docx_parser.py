"""Чтение .docx (без внешних библиотек) и распознавание тестов / билетов."""
import base64
import io
import posixpath
import random
import re
import string
import zipfile
import xml.etree.ElementTree as ET

W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
V = 'urn:schemas-microsoft-com:vml'
MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006'


def w(tag):
    return '{%s}%s' % (W, tag)


IMG_MIME = {'png': 'image/png', 'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'gif': 'image/gif',
            'bmp': 'image/bmp', 'webp': 'image/webp', 'svg': 'image/svg+xml'}
SPACES = {'\u00a0': ' ', '\u2007': ' ', '\u202f': ' ', '\t': ' ', '\r': ' ', '\n': ' '}


def uid():
    return ''.join(random.choice(string.ascii_lowercase + string.digits) for _ in range(10))


def _on(el):
    if el is None:
        return None
    v = el.get(w('val'))
    return v is None or v.lower() not in ('0', 'false', 'off', 'none')


def _roman(n):
    vals = [(1000, 'm'), (900, 'cm'), (500, 'd'), (400, 'cd'), (100, 'c'), (90, 'xc'),
            (50, 'l'), (40, 'xl'), (10, 'x'), (9, 'ix'), (5, 'v'), (4, 'iv'), (1, 'i')]
    out = ''
    for v, s in vals:
        while n >= v:
            out += s
            n -= v
    return out


def _letters(n, alphabet):
    n = max(1, n)
    k = len(alphabet)
    return alphabet[(n - 1) % k] * ((n - 1) // k + 1)


def fmt_num(n, fmt):
    if fmt in ('upperLetter',):
        return _letters(n, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ')
    if fmt in ('lowerLetter',):
        return _letters(n, 'abcdefghijklmnopqrstuvwxyz')
    if fmt == 'upperRoman':
        return _roman(n).upper()
    if fmt == 'lowerRoman':
        return _roman(n)
    if fmt == 'russianUpper':
        return _letters(n, 'АБВГДЕЖЗИКЛМНОПРСТУФХЦЧШЩЭЮЯ')
    if fmt == 'russianLower':
        return _letters(n, 'абвгдежзиклмнопрстуфхцчшщэюя')
    if fmt == 'decimalZero':
        return '%02d' % n
    return str(n)


# ---------------------------------------------------------------------------
# Извлечение строк из docx
# ---------------------------------------------------------------------------
class Docx:
    def __init__(self, data):
        try:
            self.z = zipfile.ZipFile(io.BytesIO(data))
        except zipfile.BadZipFile:
            raise ValueError('Файл повреждён или это не .docx (старый .doc нужно пересохранить как .docx)')
        names = set(self.z.namelist())
        if 'word/document.xml' not in names:
            raise ValueError('Это не похоже на .docx файл')
        self.names = names
        self.rels = self._rels()
        self._read_styles()
        self._read_numbering()
        self.counters = {}
        self.img_cache = {}

    def _xml(self, name):
        if name not in self.names:
            return None
        return ET.fromstring(self.z.read(name))

    def _rels(self):
        root = self._xml('word/_rels/document.xml.rels')
        out = {}
        if root is None:
            return out
        for rel in root:
            rid, target = rel.get('Id'), rel.get('Target') or ''
            if rel.get('TargetMode') == 'External':
                continue
            if target.startswith('/'):
                path = target.lstrip('/')
            else:
                path = posixpath.normpath(posixpath.join('word', target))
            out[rid] = path
        return out

    def _read_styles(self):
        self.styles = {}
        self.default_p = None
        self.default_bold = False
        root = self._xml('word/styles.xml')
        if root is None:
            return
        dd = root.find(w('docDefaults'))
        if dd is not None:
            b = dd.find('%s/%s/%s' % (w('rPrDefault'), w('rPr'), w('b')))
            self.default_bold = bool(_on(b))
        for st in root.findall(w('style')):
            sid = st.get(w('styleId'))
            based = st.find(w('basedOn'))
            rpr = st.find(w('rPr'))
            ppr = st.find(w('pPr'))
            num = None
            if ppr is not None and ppr.find(w('numPr')) is not None:
                np_ = ppr.find(w('numPr'))
                nid = np_.find(w('numId'))
                il = np_.find(w('ilvl'))
                num = (nid.get(w('val')) if nid is not None else None,
                       il.get(w('val')) if il is not None else None)
            self.styles[sid] = {
                'based': based.get(w('val')) if based is not None else None,
                'bold': _on(rpr.find(w('b'))) if rpr is not None else None,
                'num': num,
            }
            if st.get(w('type')) == 'paragraph' and st.get(w('default')) in ('1', 'true'):
                self.default_p = sid

    def _style_attr(self, sid, key):
        seen = 0
        while sid and sid in self.styles and seen < 20:
            v = self.styles[sid][key]
            if v is not None:
                return v
            sid = self.styles[sid]['based']
            seen += 1
        return None

    def _read_numbering(self):
        self.abstract = {}
        self.nums = {}
        root = self._xml('word/numbering.xml')
        if root is None:
            return
        for an in root.findall(w('abstractNum')):
            aid = an.get(w('abstractNumId'))
            levels = {}
            for lvl in an.findall(w('lvl')):
                il = int(lvl.get(w('ilvl')) or 0)
                fmt = lvl.find(w('numFmt'))
                txt = lvl.find(w('lvlText'))
                start = lvl.find(w('start'))
                levels[il] = {
                    'fmt': fmt.get(w('val')) if fmt is not None else 'decimal',
                    'text': txt.get(w('val')) if txt is not None else '%%%d.' % (il + 1),
                    'start': int(start.get(w('val'))) if start is not None else 1,
                }
            self.abstract[aid] = levels
        for num in root.findall(w('num')):
            nid = num.get(w('numId'))
            an = num.find(w('abstractNumId'))
            overrides = {}
            for ov in num.findall(w('lvlOverride')):
                so = ov.find(w('startOverride'))
                if so is not None:
                    overrides[int(ov.get(w('ilvl')) or 0)] = int(so.get(w('val')))
            self.nums[nid] = {'abs': an.get(w('val')) if an is not None else None, 'ov': overrides}

    def _label(self, num_id, ilvl):
        info = self.nums.get(num_id)
        if not info:
            return None, False
        levels = self.abstract.get(info['abs'], {})
        lvl = levels.get(ilvl)
        if not lvl:
            return '', True
        c = self.counters.setdefault(num_id, {})
        start = info['ov'].get(ilvl, lvl['start'])
        c[ilvl] = c.get(ilvl, start - 1) + 1
        for deeper in [k for k in c if k > ilvl]:
            del c[deeper]
        if lvl['fmt'] in ('bullet', 'none'):
            return '', False

        def rep(m):
            k = int(m.group(1)) - 1
            l2 = levels.get(k, {'fmt': 'decimal', 'start': 1})
            return fmt_num(c.get(k, l2['start']), l2['fmt'])

        return re.sub(r'%(\d)', rep, lvl['text']), True

    def _image(self, rid):
        if rid in self.img_cache:
            return self.img_cache[rid]
        src = None
        path = self.rels.get(rid)
        if path and path in self.names:
            ext = path.rsplit('.', 1)[-1].lower()
            mime = IMG_MIME.get(ext)
            if mime:
                data = self.z.read(path)
                if len(data) <= 6 * 1024 * 1024:
                    src = 'data:%s;base64,%s' % (mime, base64.b64encode(data).decode('ascii'))
        self.img_cache[rid] = src
        return src

    def _images_in(self, el):
        out = []
        for blip in el.iter('{%s}blip' % A):
            rid = blip.get('{%s}embed' % R)
            if rid:
                out.append(rid)
        for im in el.iter('{%s}imagedata' % V):
            rid = im.get('{%s}id' % R)
            if rid:
                out.append(rid)
        return [s for s in (self._image(r) for r in out) if s]

    def lines(self):
        root = self._xml('word/document.xml')
        body = root.find(w('body'))
        out = []
        self._blocks(body, out)
        return out

    def _blocks(self, node, out):
        for ch in node:
            t = ch.tag
            if t == w('p'):
                self._para(ch, out)
            elif t == w('tbl'):
                for tr in ch.findall(w('tr')):
                    for tc in tr.findall(w('tc')):
                        self._blocks(tc, out)
            elif t == w('sdt'):
                c = ch.find(w('sdtContent'))
                if c is not None:
                    self._blocks(c, out)
            elif t in (w('customXml'), w('ins')):
                self._blocks(ch, out)

    def _para(self, p, out):
        ppr = p.find(w('pPr'))
        pstyle = None
        num_id = ilvl = None
        if ppr is not None:
            ps = ppr.find(w('pStyle'))
            if ps is not None:
                pstyle = ps.get(w('val'))
            np_ = ppr.find(w('numPr'))
            if np_ is not None:
                nid = np_.find(w('numId'))
                il = np_.find(w('ilvl'))
                num_id = nid.get(w('val')) if nid is not None else None
                ilvl = il.get(w('val')) if il is not None else None
        if pstyle is None:
            pstyle = self.default_p
        if num_id is None:
            sn = self._style_attr(pstyle, 'num')
            if sn:
                num_id, ilvl = sn[0], ilvl or sn[1]
        para_bold = self._style_attr(pstyle, 'bold')
        li = None
        label = ''
        if num_id and num_id != '0':
            lv = int(ilvl or 0)
            lab, ordered = self._label(num_id, lv)
            if lab is not None:
                li = {'depth': lv, 'ordered': ordered}
                label = (lab + ' ') if lab else ''

        state = {'cur': {'segs': [[label, False]] if label else [], 'imgs': [], 'li': li}}

        def flush():
            cur = state['cur']
            text = ''.join(s[0] for s in cur['segs'])
            if text.strip() or cur['imgs']:
                cur['text'] = text
                out.append(cur)
            state['cur'] = {'segs': [], 'imgs': [], 'li': li}

        def add(text, bold):
            if not text:
                return
            text = ''.join(SPACES.get(c, c) for c in text)
            segs = state['cur']['segs']
            if segs and segs[-1][1] == bold:
                segs[-1][0] += text
            else:
                segs.append([text, bold])

        def run(r):
            rpr = r.find(w('rPr'))
            b = None
            if rpr is not None:
                if _on(rpr.find(w('vanish'))):
                    return
                b = _on(rpr.find(w('b')))
                if b is None:
                    rs = rpr.find(w('rStyle'))
                    if rs is not None:
                        b = self._style_attr(rs.get(w('val')), 'bold')
            if b is None:
                b = para_bold
            if b is None:
                b = self.default_bold
            b = bool(b)
            for ch in r:
                tag = ch.tag
                if tag == w('t'):
                    add(ch.text or '', b)
                elif tag in (w('tab'), w('ptab')):
                    add(' ', b)
                elif tag in (w('br'), w('cr')):
                    flush()
                elif tag in (w('noBreakHyphen'), w('softHyphen')):
                    add('-' if tag == w('noBreakHyphen') else '', b)
                elif tag in (w('drawing'), w('pict'), w('object')):
                    state['cur']['imgs'].extend(self._images_in(ch))
                elif tag == '{%s}AlternateContent' % MC:
                    choice = ch.find('{%s}Choice' % MC)
                    imgs = self._images_in(choice) if choice is not None else []
                    if not imgs:
                        fb = ch.find('{%s}Fallback' % MC)
                        imgs = self._images_in(fb) if fb is not None else []
                    state['cur']['imgs'].extend(imgs)

        def walk(node):
            for ch in node:
                tag = ch.tag
                if tag == w('r'):
                    run(ch)
                elif tag in (w('hyperlink'), w('ins'), w('smartTag'), w('customXml'), w('fldSimple'),
                             w('moveTo'), w('bdo'), w('dir')):
                    walk(ch)
                elif tag == w('sdt'):
                    c = ch.find(w('sdtContent'))
                    if c is not None:
                        walk(c)
                elif tag == '{%s}AlternateContent' % MC:
                    c = ch.find('{%s}Choice' % MC)
                    if c is not None:
                        walk(c)

        walk(p)
        flush()


def docx_lines(data):
    return Docx(data).lines()


# ---------------------------------------------------------------------------
# Распознавание
# ---------------------------------------------------------------------------
QNUM_RE = re.compile(
    r'^\s*(?:(?:вопрос|сұрақ|question|savol)\s*№?\s*(\d{1,4})\s*[.):\-–]?'
    r'|№\s*(\d{1,4})\s*[.):\-–]?'
    r'|(\d{1,4})\s*[.)](?!\d))\s*', re.I)
OPT_RE = re.compile(r'^\s*\(?([A-Fa-fА-Еа-е])\s*[).:](?!\d)\s*')
TICKET_RE = re.compile(
    r'^\s*(?:экзаменационный\s+)?(?:билет|билеті|bilet|ticket)\s*(?:№|n[o°]\.?|#)?\s*(\d{1,4})', re.I)
ANSWER_RE = re.compile(r'^\s*(?:ответ|жауабы|жауап|answer|javob)\s*[:.\-–—]\s*', re.I)
TAG_RE = re.compile(r'<\s*(/?)\s*(question|variantright|variant|right)\s*\d*\s*>', re.I)


def qnum(m):
    return int(m.group(1) or m.group(2) or m.group(3))


def bold_ratio(line, start=0, end=None):
    pos = b = n = 0
    for text, is_bold in line.get('segs', []):
        for c in text:
            if pos >= start and (end is None or pos < end) and not c.isspace():
                n += 1
                if is_bold:
                    b += 1
            pos += 1
    return b / n if n else 0.0


def _clean(lines):
    return [l for l in lines if (l.get('text') or '').strip() or l.get('imgs')]


# ---------------------- закрытые тесты ----------------------
def parse_closed(lines, mode='A', n_opts=5):
    lines = _clean(lines)
    if any(TAG_RE.search(l['text']) for l in lines):
        raw = _parse_tagged(lines)
    else:
        raw = _parse_generic(lines, n_opts)
    out = []
    for q in raw:
        fq = _finalize_closed(q, mode)
        if fq['text'] or fq['options']:
            out.append(fq)
    return out


def _new_q(text=''):
    return {'text': text, 'images': [], 'opts': []}


def _append_q(q, text, imgs):
    text = text.strip()
    if text:
        q['text'] = (q['text'] + '\n' + text) if q['text'] else text
    q['images'].extend(imgs)


def _mk_opt(line, om):
    off = om.end() if om else 0
    return {'text': line['text'][off:].strip(), 'bold': bold_ratio(line, off), 'images': list(line['imgs'])}


def _parse_tagged(lines):
    qs, cur, target = [], None, None
    for l in lines:
        text = l['text']
        pieces, kind, last = [], None, 0
        for m in TAG_RE.finditer(text):
            pieces.append((kind, last, m.start()))
            kind = None if m.group(1) else m.group(2).lower()
            last = m.end()
        pieces.append((kind, last, len(text)))
        for kind, s, e in pieces:
            chunk = text[s:e].strip()
            if kind == 'question':
                cur = _new_q(chunk)
                qs.append(cur)
                target = cur
            elif kind in ('variant', 'variantright', 'right'):
                if cur is None:
                    continue
                o = {'text': chunk, 'bold': bold_ratio(l, s, e), 'images': [], 'right': kind != 'variant'}
                cur['opts'].append(o)
                target = o
            elif chunk and target is not None:
                if target is cur:
                    _append_q(cur, chunk, [])
                else:
                    target['text'] = (target['text'] + ' ' + chunk).strip()
        if l['imgs'] and target is not None:
            target['images'].extend(l['imgs'])
    return qs


def _parse_generic(lines, n_opts):
    info = []
    for l in lines:
        qm = QNUM_RE.match(l['text'])
        om = OPT_RE.match(l['text'])
        info.append({'l': l, 'qm': qm, 'om': om if not qm else None})
    q_count = sum(1 for x in info if x['qm'])
    o_count = sum(1 for x in info if x['om'])
    li_all = [x for x in info if x['l'].get('li')]
    is_q = is_o = None

    if q_count >= 2:
        is_q = lambda x: bool(x['qm'])
        if o_count >= q_count:
            is_o = lambda x: bool(x['om'])
    elif li_all:
        d0 = sum(1 for x in li_all if x['l']['li']['depth'] == 0)
        d1 = len(li_all) - d0
        if d0 and d1:
            is_q = lambda x: bool(x['l'].get('li')) and x['l']['li']['depth'] == 0
            is_o = lambda x: bool(x['l'].get('li')) and x['l']['li']['depth'] > 0
        elif len(li_all) > len(info) - len(li_all):
            is_o = lambda x: bool(x['l'].get('li'))
        else:
            is_q = lambda x: bool(x['l'].get('li'))
            if o_count >= len(li_all):
                is_o = lambda x: bool(x['om'])
    elif o_count >= 2:
        is_o = lambda x: bool(x['om'])
    else:
        return _parse_chunks(lines, n_opts)

    qs = []
    if is_q:
        blocks, cur = [], None
        for x in info:
            if is_q(x):
                cur = {'head': x, 'body': []}
                blocks.append(cur)
            elif cur:
                cur['body'].append(x)
        for b in blocks:
            hl = b['head']['l']
            hm = b['head']['qm']
            q = _new_q(hl['text'][hm.end():].strip() if hm else hl['text'].strip())
            q['images'].extend(hl['imgs'])
            if is_o:
                for x in b['body']:
                    if is_o(x):
                        q['opts'].append(_mk_opt(x['l'], x['om']))
                    elif q['opts']:
                        o = q['opts'][-1]
                        o['text'] = (o['text'] + ' ' + x['l']['text'].strip()).strip()
                        o['images'].extend(x['l']['imgs'])
                    else:
                        _append_q(q, x['l']['text'], x['l']['imgs'])
            else:
                body = [x for x in b['body'] if x['l']['text'].strip()]
                for x in b['body']:
                    if not x['l']['text'].strip():
                        q['images'].extend(x['l']['imgs'])
                k = max(0, len(body) - n_opts)
                for x in body[:k]:
                    _append_q(q, x['l']['text'], x['l']['imgs'])
                for x in body[k:]:
                    q['opts'].append(_mk_opt(x['l'], x['om']))
            qs.append(q)
    else:
        cur, last_opt = None, False
        for x in info:
            if is_o(x):
                if cur is None:
                    cur = _new_q()
                    qs.append(cur)
                cur['opts'].append(_mk_opt(x['l'], x['om']))
                last_opt = True
            else:
                if cur is None or last_opt:
                    cur = _new_q()
                    qs.append(cur)
                qm = x['qm']
                t = x['l']['text'][qm.end():] if (qm and not cur['text']) else x['l']['text']
                _append_q(cur, t, x['l']['imgs'])
                last_opt = False
    return qs


def _parse_chunks(lines, n_opts):
    qs, cur = [], None
    for l in lines:
        if not l['text'].strip():
            if cur:
                cur['images'].extend(l['imgs'])
            continue
        if cur is None or len(cur['opts']) >= n_opts:
            cur = _new_q(l['text'].strip())
            cur['images'].extend(l['imgs'])
            qs.append(cur)
        else:
            cur['opts'].append(_mk_opt(l, OPT_RE.match(l['text'])))
    return qs


def _finalize_closed(q, mode):
    opts = q['opts']
    correct, issue = 0, ''
    rights = [i for i, o in enumerate(opts) if o.get('right')]
    if rights:
        correct = rights[0]
    elif mode == 'bold' and opts:
        bolds = [i for i, o in enumerate(opts) if o['bold'] >= 0.6]
        if len(bolds) == 1:
            correct = bolds[0]
        elif not bolds:
            best = max(range(len(opts)), key=lambda i: opts[i]['bold'])
            if opts[best]['bold'] > 0.25:
                correct = best
            issue = 'none'
        else:
            correct = bolds[0]
            issue = 'multiple'
    images = list(q['images'])
    for o in opts:
        images.extend(o['images'])
    return {'id': uid(), 'text': q['text'].strip(), 'images': images,
            'options': [o['text'] for o in opts], 'correct': correct, 'issue': issue}


# ---------------------- открытые вопросы ----------------------
def parse_open(lines, has_tickets=True, per_ticket=5, q_detect='auto'):
    lines = _clean(lines)
    info = []
    for l in lines:
        tm = TICKET_RE.match(l['text'])
        qm = None if tm else QNUM_RE.match(l['text'])
        info.append({'l': l, 'text': l['text'].strip(), 'tm': tm, 'qm': qm, 'bold': bold_ratio(l) >= 0.6})
    ticket_headers = sum(1 for x in info if x['tm'])
    has_markers = any(ANSWER_RE.match(x['text']) for x in info)
    numbered = [x for x in info if x['qm']]
    det = q_detect
    if det == 'auto':
        if len(numbered) >= 2:
            det = 'numbered'
        elif any(x['l'].get('li') and x['l']['li']['depth'] == 0 for x in info):
            det = 'list'
        else:
            det = 'bold'
    bold_nums = [qnum(x['qm']) for x in numbered if x['bold']]
    nb = len(bold_nums)
    seq_ok = sum(1 for a, b in zip(bold_nums, bold_nums[1:]) if b == a + 1 or b == 1)
    require_bold = det == 'numbered' and nb >= 2 and (
        nb >= 0.8 * len(numbered) or seq_ok >= 0.8 * (nb - 1))

    nums = [qnum(x['qm']) if x['qm'] and (not require_bold or x['bold']) else None for x in info]

    def later_same(i, n):
        """Есть ли дальше ещё строка с номером n до строки n+1 (значит текущая — пункт списка)."""
        j = i + 1
        prev = n
        while j < len(info) and nums[j] == prev + 1:  # пропускаем продолжение списка
            prev = nums[j]
            j += 1
        while j < len(info):
            if info[j]['tm']:
                return False
            if nums[j] == n + 1:
                return False
            if nums[j] == n:
                return True
            j += 1
        return False

    qs, cur = [], None
    ticket, expect, after_header, prev_q = 0, 1, False, False
    inner_next = None  # нумерованный список внутри ответа: 1., 2., 3. ...
    for idx, x in enumerate(info):
        if x['tm'] and ticket_headers:
            ticket = int(x['tm'].group(1))
            after_header, cur, prev_q, inner_next = True, None, False, None
            continue
        is_q = False
        if det == 'numbered':
            if nums[idx] is not None:
                n = nums[idx]
                if not qs or (after_header and (n == 1 or cur is None)):
                    is_q = True
                elif inner_next is not None and n == inner_next:
                    if n == expect and not later_same(idx, n):
                        is_q = True
                    else:
                        inner_next += 1
                elif expect <= n <= expect + 2:
                    is_q = True
                elif n == 1 and cur is not None:
                    inner_next = 2
            if is_q:
                inner_next = None
        elif det == 'list':
            is_q = bool(x['l'].get('li') and x['l']['li']['depth'] == 0 and x['text']
                        and not ANSWER_RE.match(x['text']))
        else:
            is_q = x['bold'] and bool(x['text']) and not ANSWER_RE.match(x['text'])

        if is_q:
            qtext = x['l']['text'][x['qm'].end():].strip() if x['qm'] else x['text']
            if det == 'bold' and prev_q and cur and not cur['answer']:
                _append_q(cur, qtext, x['l']['imgs'])
                continue
            cur = {'text': qtext, 'images': list(x['l']['imgs']), 'answer': [], 'answerImages': [],
                   'hTicket': ticket, 'inAnswer': not has_markers}
            qs.append(cur)
            if x['qm']:
                expect = qnum(x['qm']) + 1
            after_header, prev_q = False, True
            continue
        prev_q = False
        if cur is None:
            continue
        if has_markers and ANSWER_RE.match(x['text']):
            cur['inAnswer'] = True
            rest = ANSWER_RE.sub('', x['text'], count=1).strip()
            if rest:
                cur['answer'].append(rest)
            cur['answerImages'].extend(x['l']['imgs'])
            continue
        if not x['text'] and not cur['answer']:
            cur['images'].extend(x['l']['imgs'])
            continue
        if not cur['inAnswer']:
            _append_q(cur, x['text'], x['l']['imgs'])
            continue
        if x['text']:
            cur['answer'].append(x['text'])
        cur['answerImages'].extend(x['l']['imgs'])

    out = [{'id': uid(), 'text': q['text'].strip(), 'images': q['images'], 'answer': '\n'.join(q['answer']),
            'answerImages': q['answerImages'], 'hTicket': q['hTicket'] or 0, 'ticket': 0} for q in qs]
    from_headers = ticket_headers > 0
    assign_tickets(out, has_tickets, per_ticket, from_headers)
    return out, from_headers


def assign_tickets(qs, has_tickets, per_ticket, from_headers):
    per_ticket = max(1, int(per_ticket or 5))
    for i, q in enumerate(qs):
        if not has_tickets:
            q['ticket'] = 0
        elif from_headers:
            q['ticket'] = q.get('hTicket') or 1
        else:
            q['ticket'] = i // per_ticket + 1
