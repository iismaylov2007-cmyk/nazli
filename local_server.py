import datetime
import http.server
import json
import os
import random
import re
import socketserver
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

PORT = int(os.environ.get("PORT", "8080"))
ROOT_DIR = Path(__file__).resolve().parent
PUBLIC_TESTS_DIR = ROOT_DIR / "public_tests"
PUBLIC_TESTS_DIR.mkdir(exist_ok=True)

DEFAULT_API_KEY = os.environ.get("GEMINI_API_KEY", "")
ADMIN_PASSWORD = os.environ.get("CREATOR_PASSWORD", "ghrdmbd")
ROOM_TTL_MS = 6 * 60 * 60 * 1000

DEFAULT_SYSTEM_INSTRUCTION = """Ты — строгий экзаменатор университета.

Я буду записывать ответы на экзаменационные билеты.

Твои обязанности:

1. Внимательно читать мой ответ до конца.
2. Проверять фактическую правильность написанного.
3. Отмечать пропущенные важные определения, даты, имена и термины.
4. Не требовать дословного воспроизведения эталонного ответа, если смысл передан правильно.
5. Не засчитывать неправильные утверждения только потому, что остальная часть ответа верна.
6. После завершения ответа выставлять оценку от 0 до 10.
7. Объяснять, что именно я упустил и что нужно исправить.

Будь строгим и объективным. Не завышай оценки ради поддержки."""

FALLBACK_MODELS = [
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash-lite-preview",
    "gemini-3.1-flash-lite",
    "gemini-3.1-flash-lite-preview",
    "gemini-2.5-flash-lite",
    "gemini-2.5-flash",
]


def now_ms():
    return int(time.time() * 1000)


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def clean_student_name(name):
    return " ".join(str(name or "").split())[:48]


def parse_data_url(data_url: str):
    if not isinstance(data_url, str):
        return None
    m = re.match(r"^data:([^;]+);base64,(.+)$", data_url, re.DOTALL)
    if not m:
        return None
    return {"mimeType": m.group(1), "data": re.sub(r"\s+", "", m.group(2))}


def append_imgs_to_parts(parts, urls, label):
    if not urls:
        return
    valid = [parse_data_url(u) for u in urls]
    valid = [v for v in valid if v]
    if not valid:
        return
    parts.append({"text": f"\n[{label} — приложено изображений: {len(valid)}]\n"})
    for v in valid:
        parts.append({"inlineData": v})


def build_gemini_payload(items, system_instruction, include_schema=True):
    parts = [
        {
            "text": (
                "Проверь ответы студента на экзаменационные вопросы ниже строго по твоей инструкции.\n"
                "Студент может приложить фото нарисованной от руки схемы, графика или рукописного математического решения — обязательно внимательно прочитай и проверь все изображения ответа студента!\n"
                "Верни ответ СТРОГО в формате JSON объекта со структурой:\n"
                "{\n"
                '  "results": [\n'
                "    {\n"
                '      "index": <число index из вопроса>,\n'
                '      "score": <оценка от 0 до maxPoints>,\n'
                '      "verdict": "<краткий вердикт в 3-7 слов>",\n'
                '      "correctPoints": "<что в ответе студента раскрыто верно по смыслу>",\n'
                '      "missedDetails": "<какие важные определения, формулы, даты, имена, факты и термины упущены>",\n'
                '      "errorsToFix": "<фактические или математические ошибки/неточности и что конкретно нужно исправить и подучить>",\n'
                '      "detailedFeedback": "<объективное итоговое объяснение оценки от лица строгого экзаменатора>"\n'
                "    }\n"
                "  ],\n"
                '  "overallSummary": "<общее резюме экзаменатора по всей работе и рекомендации для подготовки>"\n'
                "}\n"
                "Пиши все поля на русском языке. Если ответ поверхностный, содержит ошибки или не раскрывает суть — снижай балл строго и объективно."
            )
        }
    ]

    for item in items:
        max_pts = item.get("maxPoints") or 10
        ref = (item.get("referenceAnswer") or "").strip()
        if not ref:
            ref = "(Эталонный ответ в документе отсутствует — проверяй по строгим академическим знаниям университетского курса)"
        idx = item.get("index", 0)
        q_num = item.get("questionNumber") or (idx + 1)
        parts.append(
            {
                "text": (
                    f"\n=== ВОПРОС (index: {idx}, Номер: {q_num}, Максимум баллов: {max_pts}) ===\n"
                    f"Формулировка вопроса:\n{item.get('question', '')}\n"
                )
            }
        )
        q_imgs = item.get("questionImages") if item.get("questionImages") is not None else (item.get("images") or [])
        append_imgs_to_parts(parts, q_imgs, "Изображение к условию вопроса")

        parts.append({"text": f"\nЭталонный ответ:\n{ref}\n"})
        append_imgs_to_parts(parts, item.get("referenceImages") or [], "Изображение из эталонного ответа")

        st_text = (item.get("studentAnswer") or "").strip() or "(Студент отправил свой ответ в виде фото/схемы ниже)"
        parts.append({"text": f"\nОтвет СТУДЕНТА:\n{st_text}\n"})
        append_imgs_to_parts(parts, item.get("studentImages") or [], "ФОТО / СХЕМА ОТВЕТА СТУДЕНТА")

    gen_cfg = {
        "temperature": 0.15,
        "responseMimeType": "application/json",
    }
    if include_schema:
        gen_cfg["responseSchema"] = {
            "type": "OBJECT",
            "properties": {
                "results": {
                    "type": "ARRAY",
                    "items": {
                        "type": "OBJECT",
                        "properties": {
                            "index": {"type": "INTEGER"},
                            "score": {"type": "NUMBER"},
                            "verdict": {"type": "STRING"},
                            "correctPoints": {"type": "STRING"},
                            "missedDetails": {"type": "STRING"},
                            "errorsToFix": {"type": "STRING"},
                            "detailedFeedback": {"type": "STRING"},
                        },
                        "required": [
                            "index",
                            "score",
                            "verdict",
                            "missedDetails",
                            "errorsToFix",
                            "detailedFeedback",
                        ],
                    },
                },
                "overallSummary": {"type": "STRING"},
            },
            "required": ["results", "overallSummary"],
        }

    return {
        "systemInstruction": {
            "role": "system",
            "parts": [{"text": (system_instruction or "").strip() or DEFAULT_SYSTEM_INSTRUCTION}],
        },
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": gen_cfg,
    }


def build_blitz_payload(source_items, count=5, include_schema=True):
    material = "\n\n".join(
        f"Билетный вопрос {idx + 1}: {it.get('question', '')}\nКонспект ответа: {str(it.get('referenceAnswer', ''))[:2200]}"
        for idx, it in enumerate(source_items)
    )
    gen_cfg = {
        "temperature": 0.3,
        "responseMimeType": "application/json",
    }
    if include_schema:
        gen_cfg["responseSchema"] = {
            "type": "OBJECT",
            "properties": {
                "questions": {
                    "type": "ARRAY",
                    "items": {
                        "type": "OBJECT",
                        "properties": {
                            "text": {"type": "STRING"},
                            "options": {"type": "ARRAY", "items": {"type": "STRING"}},
                            "correctIndex": {"type": "INTEGER"},
                        },
                        "required": ["text", "options", "correctIndex"],
                    },
                }
            },
            "required": ["questions"],
        }
    return {
        "systemInstruction": {
            "parts": [
                {
                    "text": "Ты — университетский преподаватель. Составь качественный закрытый блиц-тест строго по приведённому материалу билета для самопроверки студента."
                }
            ]
        },
        "contents": [
            {
                "role": "user",
                "parts": [
                    {
                        "text": (
                            f"По материалам ниже составь ровно {count} тестовых вопросов на русском языке.\n"
                            "У каждого вопроса должно быть ровно 4 варианта ответа (массив options из 4 строк БЕЗ букв A/B/C/D в начале) и индекс правильного ответа correctIndex (число от 0 до 3).\n"
                            "Проверяй ключевые определения, даты, формулы, факты и причинно-следственные связи.\n"
                            "ВАЖНО для математики и физики: НЕ пиши программистские знаки !=, <=, >= и * и НЕ пиши alpha/beta латиницей — используй красивые математические символы Unicode (≠, ≤, ≥, →, ⇒, ∞, α, β, γ, λ, π, ·) и аккуратную запись индексов/степеней/дробей (например: \\frac{1}{n!}, \\sum_{n=0}^{+\\infty}, \\lim_{n \\to \\infty}, e^{\\alpha x}, C_{1}, k_{1} ≠ k_{2}).\n"
                            'Верни строго JSON: { "questions": [ { "text": "...", "options": ["...", "...", "...", "..."], "correctIndex": 0 } ] }\n\n'
                            f"МАТЕРИАЛ:\n{material}"
                        )
                    }
                ],
            }
        ],
        "generationConfig": gen_cfg,
    }


def extract_json_from_candidate(raw_data):
    candidates = raw_data.get("candidates") or []
    parts = (candidates[0].get("content") or {}).get("parts") or [] if candidates else []
    text = ""
    for p in parts:
        if isinstance(p.get("text"), str) and not p.get("thought"):
            text += p["text"]
    if not text and parts and isinstance(parts[0].get("text"), str):
        text = parts[0]["text"]
    text = text.strip()
    m = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, re.IGNORECASE)
    if m:
        text = m.group(1).strip()
    return json.loads(text)


def sanitize_room_for_client(room):
    if not room:
        return None
    hide_right = room.get("status") in ("question", "lobby")
    cur_q = int(room.get("currentQ") or 0)
    sanitized_qs = []
    for idx, q in enumerate(room.get("questions") or []):
        sanitized_qs.append(
            {
                **q,
                "correctIndex": -1 if (hide_right and idx >= cur_q) else q.get("correctIndex", 0),
            }
        )
    return {**room, "questions": sanitized_qs}


class PortalRequestHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def send_json(self, status_code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/stats":
            return self.handle_get_stats(parsed.query)
        return super().do_GET()

    def do_POST(self):
        parsed_path = urllib.parse.urlparse(self.path).path
        length = int(self.headers.get("Content-Length", "0"))
        raw_body = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"

        if parsed_path == "/api/grade":
            self.handle_grade(raw_body)
        elif parsed_path == "/api/stats":
            self.handle_post_stats(raw_body)
        elif parsed_path == "/api/journal":
            self.handle_post_journal(raw_body)
        elif parsed_path == "/api/local-publish":
            self.handle_local_publish(raw_body)
        else:
            self.send_json(404, {"error": "Endpoint not found"})

    def _normalize_stats(self, raw):
        raw = raw if isinstance(raw, dict) else {}
        ann = raw.get("announcement") if isinstance(raw.get("announcement"), dict) else {}
        return {
            "version": 2,
            "updatedAt": raw.get("updatedAt") or now_iso(),
            "students": raw.get("students") if isinstance(raw.get("students"), dict) else {},
            "attempts": raw.get("attempts") if isinstance(raw.get("attempts"), list) else [],
            "wrongCounts": raw.get("wrongCounts") if isinstance(raw.get("wrongCounts"), dict) else {},
            "reports": raw.get("reports") if isinstance(raw.get("reports"), list) else [],
            "announcement": {
                "text": str(ann.get("text") or ""),
                "exams": ann.get("exams") if isinstance(ann.get("exams"), list) else [],
                "updatedAt": ann.get("updatedAt"),
            },
            "rooms": raw.get("rooms") if isinstance(raw.get("rooms"), dict) else {},
        }

    def _read_local_stats(self):
        p = ROOT_DIR / "local_stats.json"
        if p.exists():
            try:
                return self._normalize_stats(json.loads(p.read_text(encoding="utf-8")))
            except Exception:
                pass
        return self._normalize_stats({})

    def _write_local_stats(self, data):
        data["updatedAt"] = now_iso()
        (ROOT_DIR / "local_stats.json").write_text(
            json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"
        )

    def _public_stats_response(self, data, extra=None):
        public_data = {k: v for k, v in data.items() if k != "rooms"}
        res = {"configured": True, "serverNow": now_ms(), **public_data}
        if extra:
            res.update(extra)
        return res

    def handle_get_stats(self, query_str=""):
        data = self._read_local_stats()
        qs = urllib.parse.parse_qs(query_str or "")
        pin = (qs.get("pin", [""])[0] or "").strip()
        if pin:
            room = data["rooms"].get(pin)
            if room and room.get("status") == "question":
                limit_ms = (int(room.get("timePerQ") or 20)) * 1000
                if now_ms() - int(room.get("questionStartedAt") or 0) > limit_ms + 1500:
                    room["status"] = "scoreboard"
                    self._write_local_stats(data)
            return self.send_json(
                200,
                {
                    "configured": True,
                    "serverNow": now_ms(),
                    "room": sanitize_room_for_client(room),
                },
            )
        self.send_json(200, self._public_stats_response(data))

    def handle_post_stats(self, raw_body):
        body = json.loads(raw_body)
        action = body.get("action")
        data = self._read_local_stats()
        now = now_iso()

        if action == "register_student":
            sid = str(body.get("studentId") or "").strip()[:64]
            name = clean_student_name(body.get("name"))
            if not sid or not name:
                return self.send_json(400, {"error": "Укажите имя студента."})
            ex = data["students"].get(sid)
            if ex and ex.get("lockedByAdmin"):
                ex["lastSeenAt"] = now
            else:
                data["students"][sid] = {
                    "id": sid,
                    "name": name,
                    "lockedByAdmin": False,
                    "registeredAt": (ex or {}).get("registeredAt", now),
                    "lastSeenAt": now,
                }
            self._write_local_stats(data)
            return self.send_json(200, self._public_stats_response(data, {"student": data["students"][sid]}))

        if action == "record_attempt":
            att = body.get("attempt") or {}
            sid = str(att.get("studentId") or "").strip()[:64]
            if not sid or not att.get("subject"):
                return self.send_json(400, {"error": "Некорректные данные попытки."})
            if sid not in data["students"]:
                data["students"][sid] = {
                    "id": sid,
                    "name": clean_student_name(att.get("studentName")) or "Студент",
                    "lockedByAdmin": False,
                    "registeredAt": now,
                    "lastSeenAt": now,
                }
            else:
                data["students"][sid]["lastSeenAt"] = now

            test_id = str(att.get("testId") or "").strip()
            wrong_nums = att.get("wrongQuestionNumbers")
            if test_id and isinstance(wrong_nums, list) and wrong_nums:
                bucket = data["wrongCounts"].setdefault(test_id, {})
                for qn in wrong_nums[:350]:
                    try:
                        k = str(int(qn))
                    except Exception:
                        k = "0"
                    if k != "0":
                        bucket[k] = int(bucket.get(k) or 0) + 1

            rec = None
            if not att.get("isDraft"):
                official_name = data["students"][sid]["name"]
                score = max(0.0, round(float(att.get("score") or 0), 2))
                max_score = max(0.1, round(float(att.get("maxScore") or 1), 2))
                percent = min(100, max(0, round((score / max_score) * 100)))
                rec = {
                    "id": f"att_{now_ms()}_{random.randint(1000, 9999)}",
                    "studentId": sid,
                    "studentName": official_name,
                    "testId": test_id,
                    "subject": str(att.get("subject") or "")[:120],
                    "testType": "open" if att.get("testType") == "open" else "closed",
                    "modeLabel": str(att.get("modeLabel") or "")[:100],
                    "isExamSim": bool(att.get("isExamSim")),
                    "isKahootWin": bool(att.get("isKahootWin")),
                    "score": score,
                    "maxScore": max_score,
                    "percent": percent,
                    "correctCount": int(att.get("correctCount") or 0),
                    "totalQuestions": int(att.get("totalQuestions") or 0),
                    "completedAt": now,
                }
                data["attempts"].append(rec)

            self._write_local_stats(data)
            return self.send_json(200, self._public_stats_response(data, {"recorded": rec}))

        if action == "submit_report":
            rep = body.get("report") or {}
            comment = str(rep.get("comment") or "").strip()[:500]
            if not comment:
                return self.send_json(400, {"error": "Опишите замеченную ошибку."})
            sid = str(rep.get("studentId") or "").strip()[:64]
            sname = (data["students"].get(sid) or {}).get("name") or clean_student_name(rep.get("studentName")) or "Студент"
            new_rep = {
                "id": f"rep_{now_ms()}_{random.randint(100, 999)}",
                "testId": str(rep.get("testId") or ""),
                "subject": str(rep.get("subject") or "")[:120],
                "testType": "open" if rep.get("testType") == "open" else "closed",
                "questionNumber": int(rep.get("questionNumber") or 1),
                "questionPreview": str(rep.get("questionPreview") or "")[:220],
                "studentId": sid,
                "studentName": sname,
                "comment": comment,
                "status": "open",
                "createdAt": now,
            }
            data["reports"].append(new_rep)
            self._write_local_stats(data)
            return self.send_json(200, self._public_stats_response(data, {"report": new_rep}))

        if action == "kahoot_create":
            host_id = str(body.get("hostId") or "").strip()[:64]
            host_name = (data["students"].get(host_id) or {}).get("name") or clean_student_name(body.get("hostName")) or "Ведущий"
            raw_qs = (body.get("questions") or [])[:50]
            if not host_id or not raw_qs:
                return self.send_json(400, {"error": "Не удалось создать комнату без вопросов."})
            pin = str(random.randint(1000, 9999))
            for _ in range(20):
                cand = str(random.randint(1000, 9999))
                if cand not in data["rooms"]:
                    pin = cand
                    break
            clean_qs = [
                {
                    "number": q.get("number") or (idx + 1),
                    "text": str(q.get("text") or "")[:1600],
                    "textHtml": str(q.get("textHtml") or "")[:3600],
                    "options": [str(o or "")[:450] for o in (q.get("options") or [])[:5]],
                    "optionsHtml": [str(o or "")[:1200] for o in (q.get("optionsHtml") or [])[:5]],
                    "correctIndex": max(0, int(q.get("correctIndex") or 0)),
                }
                for idx, q in enumerate(raw_qs)
            ]
            room = {
                "pin": pin,
                "hostId": host_id,
                "hostName": host_name,
                "testId": str(body.get("testId") or ""),
                "subject": str(body.get("subject") or "Предмет")[:120],
                "timePerQ": max(8, min(90, int(body.get("timePerQ") or 20))),
                "status": "lobby",
                "currentQ": 0,
                "questionStartedAt": 0,
                "questions": clean_qs,
                "players": {
                    host_id: {
                        "id": host_id,
                        "name": host_name,
                        "score": 0,
                        "streak": 0,
                        "lastPoints": 0,
                        "answers": {},
                    }
                },
                "createdAt": now,
            }
            data["rooms"][pin] = room
            self._write_local_stats(data)
            return self.send_json(200, {"configured": True, "serverNow": now_ms(), "room": sanitize_room_for_client(room)})

        if action == "kahoot_join":
            pin = str(body.get("pin") or "").strip()
            room = data["rooms"].get(pin)
            if not room:
                return self.send_json(404, {"error": f"Комната с PIN-кодом {pin} не найдена."})
            sid = str(body.get("studentId") or "").strip()[:64]
            sname = (data["students"].get(sid) or {}).get("name") or clean_student_name(body.get("studentName")) or "Игрок"
            if sid not in room["players"]:
                room["players"][sid] = {
                    "id": sid,
                    "name": sname,
                    "score": 0,
                    "streak": 0,
                    "lastPoints": 0,
                    "answers": {},
                }
                self._write_local_stats(data)
            return self.send_json(200, {"configured": True, "serverNow": now_ms(), "room": sanitize_room_for_client(room)})

        if action == "kahoot_advance":
            pin = str(body.get("pin") or "").strip()
            room = data["rooms"].get(pin)
            if not room:
                return self.send_json(404, {"error": "Комната не найдена."})
            if room.get("hostId") != body.get("hostId"):
                return self.send_json(403, {"error": "Только создатель комнаты может переключать раунды."})
            st = room.get("status")
            if st == "lobby":
                room["status"] = "question"
                room["currentQ"] = 0
                room["questionStartedAt"] = now_ms()
                for p in room["players"].values():
                    p["lastPoints"] = 0
            elif st == "question":
                room["status"] = "scoreboard"
            elif st == "scoreboard":
                if room["currentQ"] + 1 < len(room["questions"]):
                    room["currentQ"] += 1
                    room["status"] = "question"
                    room["questionStartedAt"] = now_ms()
                    for p in room["players"].values():
                        p["lastPoints"] = 0
                else:
                    room["status"] = "finished"
            self._write_local_stats(data)
            return self.send_json(200, {"configured": True, "serverNow": now_ms(), "room": sanitize_room_for_client(room)})

        if action == "kahoot_answer":
            pin = str(body.get("pin") or "").strip()
            room = data["rooms"].get(pin)
            if not room:
                return self.send_json(404, {"error": "Комната не найдена."})
            sid = str(body.get("studentId") or "").strip()[:64]
            q_idx = int(body.get("qIdx") or 0)
            opt_idx = int(body.get("optIdx") or 0)
            q_key = str(q_idx)
            if sid not in room["players"]:
                room["players"][sid] = {
                    "id": sid,
                    "name": (data["students"].get(sid) or {}).get("name") or clean_student_name(body.get("studentName")) or "Игрок",
                    "score": 0,
                    "streak": 0,
                    "lastPoints": 0,
                    "answers": {},
                }
            player = room["players"][sid]
            if room.get("status") == "question" and q_idx == int(room.get("currentQ") or 0) and q_key not in player["answers"]:
                q = room["questions"][q_idx]
                limit_ms = int(room.get("timePerQ") or 20) * 1000
                elapsed_ms = max(0, now_ms() - int(room.get("questionStartedAt") or now_ms()))
                is_correct = opt_idx == int(q.get("correctIndex") or 0) and elapsed_ms <= limit_ms + 2500
                pts = 0
                if is_correct:
                    speed_ratio = max(0.0, min(1.0, 1.0 - (elapsed_ms / limit_ms)))
                    base_pts = round(100 + 50 * speed_ratio)
                    player["streak"] = int(player.get("streak") or 0) + 1
                    streak_bonus = min(45, (player["streak"] - 1) * 15)
                    pts = base_pts + streak_bonus
                else:
                    player["streak"] = 0
                player["score"] = int(player.get("score") or 0) + pts
                player["lastPoints"] = pts
                player["answers"][q_key] = {
                    "optIdx": opt_idx,
                    "correct": is_correct,
                    "points": pts,
                    "elapsedMs": elapsed_ms,
                }
                all_players = list(room["players"].values())
                if all_players and all(q_key in (pl.get("answers") or {}) for pl in all_players):
                    room["status"] = "scoreboard"
                self._write_local_stats(data)
            return self.send_json(200, {"configured": True, "serverNow": now_ms(), "room": sanitize_room_for_client(room)})

        if body.get("adminPassword") != ADMIN_PASSWORD:
            return self.send_json(403, {"error": "Неверный пароль администратора."})

        if action == "rename_student":
            sid = str(body.get("studentId") or "").strip()
            new_name = clean_student_name(body.get("newName"))
            if not sid or not new_name:
                return self.send_json(400, {"error": "Укажите новое имя."})
            data["students"].setdefault(sid, {"id": sid, "registeredAt": now})
            data["students"][sid]["name"] = new_name
            data["students"][sid]["lockedByAdmin"] = True
            for a in data["attempts"]:
                if a.get("studentId") == sid:
                    a["studentName"] = new_name
            self._write_local_stats(data)
            return self.send_json(200, self._public_stats_response(data))

        if action == "delete_attempt":
            aid = str(body.get("attemptId") or "")
            data["attempts"] = [a for a in data["attempts"] if a.get("id") != aid]
            self._write_local_stats(data)
            return self.send_json(200, self._public_stats_response(data))

        if action == "delete_student":
            sid = str(body.get("studentId") or "")
            data["students"].pop(sid, None)
            data["attempts"] = [a for a in data["attempts"] if a.get("studentId") != sid]
            self._write_local_stats(data)
            return self.send_json(200, self._public_stats_response(data))

        if action == "reset_stats":
            data["attempts"] = []
            data["wrongCounts"] = {}
            if body.get("clearStudents"):
                data["students"] = {}
            self._write_local_stats(data)
            return self.send_json(200, self._public_stats_response(data))

        if action == "save_announcement":
            ann = body.get("announcement") or {}
            exams = []
            for i, ex in enumerate((ann.get("exams") or [])[:15]):
                exams.append(
                    {
                        "id": ex.get("id") or f"ex_{now_ms()}_{i}",
                        "subject": str(ex.get("subject") or "").strip()[:100],
                        "dateTime": str(ex.get("dateTime") or "").strip()[:40],
                        "room": str(ex.get("room") or "").strip()[:60],
                    }
                )
            data["announcement"] = {
                "text": str(ann.get("text") or "").strip()[:600],
                "exams": exams,
                "updatedAt": now,
            }
            self._write_local_stats(data)
            return self.send_json(200, self._public_stats_response(data))

        if action == "resolve_report":
            rid = str(body.get("reportId") or "").strip()
            for r in data["reports"]:
                if r.get("id") == rid:
                    r["status"] = "resolved"
            self._write_local_stats(data)
            return self.send_json(200, self._public_stats_response(data))

        if action == "delete_report":
            rid = str(body.get("reportId") or "").strip()
            data["reports"] = [r for r in data["reports"] if r.get("id") != rid]
            self._write_local_stats(data)
            return self.send_json(200, self._public_stats_response(data))

        self.send_json(400, {"error": "Неизвестное действие."})

    def _default_journal(self):
        return {
            "version": 1,
            "updatedAt": now_iso(),
            "students": [
                {"code": "1", "name": "Исмаил"},
                {"code": "2", "name": "Равиль"},
                {"code": "3", "name": "Мураз"},
                {"code": "4", "name": "Анар"},
                {"code": "5", "name": "Эльмир"},
                {"code": "6", "name": "Юсиф"},
                {"code": "7", "name": "Наргиз"},
                {"code": "8", "name": "Магомед"},
                {"code": "9", "name": "Гюлай"},
                {"code": "10", "name": "Кянан"},
                {"code": "11", "name": "Субхан"},
                {"code": "12", "name": "Зенфира"},
                {"code": "13", "name": "Саид"},
            ],
            "subjects": [],
            "records": {},
        }

    def _normalize_journal(self, raw):
        base = self._default_journal()
        if not isinstance(raw, dict):
            return base
        students, seen_codes = [], set()
        for st in (raw.get("students") if isinstance(raw.get("students"), list) else base["students"]):
            code = " ".join(str((st or {}).get("code") or "").split())[:24]
            name = clean_student_name((st or {}).get("name"))
            if code and name and code not in seen_codes:
                seen_codes.add(code)
                students.append({"code": code, "name": name})
        subjects, seen_sids = [], set()
        for idx, sb in enumerate(raw.get("subjects") if isinstance(raw.get("subjects"), list) else []):
            sid = " ".join(str((sb or {}).get("id") or f"subj_{idx + 1}").split())[:48]
            name = " ".join(str((sb or {}).get("name") or "").split())[:80]
            if not sid or not name or sid in seen_sids:
                continue
            seen_sids.add(sid)
            stype = (sb or {}).get("type") if (sb or {}).get("type") in ("sem", "lab", "both") else "sem"
            subjects.append({
                "id": sid,
                "name": name,
                "type": stype,
                "absenceLimit": max(0, int((sb or {}).get("absenceLimit") or 0)),
                "totalSem": max(0, int((sb or {}).get("totalSem") or 0)),
                "totalLab": max(0, int((sb or {}).get("totalLab") or 0)),
            })
        records = {}
        raw_recs = raw.get("records") if isinstance(raw.get("records"), dict) else {}
        for k, v in raw_recs.items():
            if "__" not in k or not isinstance(v, dict):
                continue
            sc, sbid = k.split("__", 1)
            if sc not in seen_codes or sbid not in seen_sids:
                continue
            def _clean_pair(arr, d_arr):
                out_g, out_d = [], []
                src_g = arr if isinstance(arr, list) else []
                src_d = d_arr if isinstance(d_arr, list) else []
                for idx_g, g in enumerate(src_g):
                    dt_str = str(src_d[idx_g] or "").strip()[:40] if idx_g < len(src_d) else ""
                    if g in ("*", "★"):
                        out_g.append("*")
                        out_d.append(dt_str)
                    else:
                        try:
                            n = round(float(g))
                            if 0 <= n <= 10:
                                out_g.append(n)
                                out_d.append(dt_str)
                        except Exception:
                            pass
                return out_g, out_d
            sem, sem_dates = _clean_pair(v.get("sem"), v.get("semDates"))
            lab, lab_dates = _clean_pair(v.get("lab"), v.get("labDates"))
            abs_cnt = max(0, int(v.get("absences") or 0))
            raw_abs_d = [str(x or "").strip()[:40] for x in (v.get("absenceDates") if isinstance(v.get("absenceDates"), list) else [])]
            abs_dates = raw_abs_d[:abs_cnt]
            while len(abs_dates) < abs_cnt:
                abs_dates.insert(0, "")
            if abs_cnt > 0 or sem or lab:
                records[k] = {
                    "absences": abs_cnt,
                    "absenceDates": abs_dates,
                    "sem": sem,
                    "semDates": sem_dates,
                    "lab": lab,
                    "labDates": lab_dates,
                }
        history = []
        for idx_h, h in enumerate((raw.get("history") if isinstance(raw.get("history"), list) else [])[:2000]):
            if not isinstance(h, dict):
                continue
            txt = " ".join(str(h.get("text") or "").split())[:180]
            if not txt:
                continue
            history.append({
                "id": str(h.get("id") or f"h_{idx_h}")[:48],
                "at": str(h.get("at") or now_iso()).strip()[:40],
                "kind": str(h.get("kind") or "info")[:24],
                "studentCode": str(h.get("studentCode") or "")[:24],
                "studentName": str(h.get("studentName") or "")[:48],
                "subjectId": str(h.get("subjectId") or "")[:48],
                "subjectName": str(h.get("subjectName") or "")[:80],
                "text": txt,
            })
        return {
            "version": max(1, int(raw.get("version") or 1)),
            "updatedAt": raw.get("updatedAt") or base["updatedAt"],
            "students": students,
            "subjects": subjects,
            "records": records,
            "history": history,
        }

    def _read_local_journal(self):
        p = ROOT_DIR / "local_journal.json"
        if p.exists():
            try:
                return self._normalize_journal(json.loads(p.read_text(encoding="utf-8")))
            except Exception:
                pass
        return {**self._default_journal(), "history": []}

    def _write_local_journal(self, data):
        data["updatedAt"] = now_iso()
        (ROOT_DIR / "local_journal.json").write_text(
            json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"
        )

    def _build_student_journal_payload(self, jdata, student):
        subjs = []
        for sb in jdata["subjects"]:
            rec = jdata["records"].get(f"{student['code']}__{sb['id']}") or {}
            raw_sem = rec.get("sem") or []
            raw_sem_d = rec.get("semDates") or []
            raw_lab = rec.get("lab") or []
            raw_lab_d = rec.get("labDates") or []
            sem_g, sem_d = [], []
            for i, g in enumerate(raw_sem):
                if isinstance(g, int) and 0 <= g <= 10:
                    sem_g.append(g)
                    sem_d.append(str(raw_sem_d[i] or "") if i < len(raw_sem_d) else "")
            lab_g, lab_d = [], []
            for i, g in enumerate(raw_lab):
                if isinstance(g, int) and 0 <= g <= 10:
                    lab_g.append(g)
                    lab_d.append(str(raw_lab_d[i] or "") if i < len(raw_lab_d) else "")
            abs_cnt = max(0, int(rec.get("absences") or 0))
            raw_abs_d = [str(x or "") for x in (rec.get("absenceDates") or [])]
            abs_d = raw_abs_d[:abs_cnt]
            while len(abs_d) < abs_cnt:
                abs_d.insert(0, "")
            subjs.append({
                "id": sb["id"],
                "name": sb["name"],
                "type": sb["type"],
                "absenceLimit": sb["absenceLimit"],
                "totalSem": sb["totalSem"],
                "totalLab": sb["totalLab"],
                "absences": abs_cnt,
                "absenceDates": abs_d,
                "semGrades": sem_g,
                "semGradeDates": sem_d,
                "labGrades": lab_g,
                "labGradeDates": lab_d,
                "semUsedLessons": len(raw_sem),
                "labUsedLessons": len(raw_lab),
            })
        return {
            "version": jdata["version"],
            "updatedAt": jdata["updatedAt"],
            "student": {"code": student["code"], "name": student["name"]},
            "subjects": subjs,
        }

    def handle_post_journal(self, raw_body):
        body = json.loads(raw_body)
        action = body.get("action")
        jdata = self._read_local_journal()

        if action == "student_get":
            raw_code = str(body.get("code") or "").strip()
            if not raw_code:
                return self.send_json(400, {"error": "Введите ваш код (1–13)."})
            if raw_code == ADMIN_PASSWORD:
                owner = next((s for s in jdata["students"] if s["code"] == "1"), jdata["students"][0] if jdata["students"] else {"code": "1", "name": "Исмаил"})
                return self.send_json(200, {"configured": True, "isAdminLogin": True, **self._build_student_journal_payload(jdata, owner)})
            st = next((s for s in jdata["students"] if s["code"].lower() == raw_code.lower()), None)
            if not st:
                return self.send_json(404, {"error": "Неверная пара кодового имени и кода! Проверьте номер (1–13) и имя по списку."})
            if body.get("requireCodeName"):
                code_name = clean_student_name(body.get("codeName"))
                if not code_name or code_name.lower() != st["name"].lower():
                    return self.send_json(403, {"error": "Неверная пара кодового имени и кода! Проверьте своё имя по списку группы и номер (1–13)."})
            return self.send_json(200, {"configured": True, **self._build_student_journal_payload(jdata, st)})

        if body.get("adminPassword") != ADMIN_PASSWORD:
            return self.send_json(403, {"error": "Неверный пароль администратора."})

        if action == "admin_get":
            return self.send_json(200, {"configured": True, "journal": jdata})

        if action == "admin_save":
            base_v = body.get("baseVersion")
            if isinstance(base_v, int) and not body.get("forceOverwrite") and base_v != jdata["version"]:
                return self.send_json(409, {
                    "conflict": True,
                    "error": "Журнал был обновлён на другом устройстве! Загружена свежая версия.",
                    "journal": jdata,
                })
            incoming = self._normalize_journal({**(body.get("journal") or {}), "version": jdata["version"] + 1})
            self._write_local_journal(incoming)
            return self.send_json(200, {"configured": True, "saved": True, "journal": incoming})

        self.send_json(400, {"error": "Неизвестное действие журнала."})

    def handle_local_publish(self, raw_body):
        try:
            data = json.loads(raw_body)
            manifest = data.get("manifest")
            tests = data.get("tests") or []
            if not isinstance(manifest, dict):
                return self.send_json(400, {"error": "Invalid manifest"})

            PUBLIC_TESTS_DIR.mkdir(exist_ok=True)
            keep_files = {"manifest.json"}
            for t in tests:
                tid = re.sub(r"[^a-zA-Z0-9_-]", "", str(t.get("id", "")))
                if not tid:
                    continue
                fname = f"{tid}.json"
                keep_files.add(fname)
                (PUBLIC_TESTS_DIR / fname).write_text(
                    json.dumps(t, ensure_ascii=False, indent=2), encoding="utf-8"
                )

            (PUBLIC_TESTS_DIR / "manifest.json").write_text(
                json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
            )

            for existing in PUBLIC_TESTS_DIR.glob("*.json"):
                if existing.name not in keep_files:
                    existing.unlink(missing_ok=True)

            self.send_json(200, {"ok": True, "savedTests": len(tests)})
        except Exception as exc:
            self.send_json(500, {"error": str(exc)})

    def handle_grade(self, raw_body):
        try:
            body = json.loads(raw_body)
            api_key = (body.get("apiKey") or "").strip() or DEFAULT_API_KEY
            if not api_key:
                return self.send_json(
                    400,
                    {
                        "error": "API ключ не указан. Вставьте ключ в Режиме создателя → Настройки ИИ (или задайте GEMINI_API_KEY)."
                    },
                )
            requested_model = (body.get("model") or "").strip() or "gemini-3.5-flash-lite"
            is_blitz = body.get("action") == "generate_blitz"
            sys_inst = body.get("systemInstruction") or DEFAULT_SYSTEM_INSTRUCTION
            items = body.get("items") or []
            source_items = body.get("sourceItems") or []
            blitz_count = max(3, min(10, int(body.get("count") or 5)))

            if not is_blitz and not items:
                return self.send_json(400, {"error": "Нет ответов для проверки."})
            if is_blitz and not source_items:
                return self.send_json(400, {"error": "Нет текста билета для генерации блиц-теста."})

            models_to_try = [requested_model] + [
                m for m in FALLBACK_MODELS if m != requested_model
            ]
            last_error = None

            for model in models_to_try:
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{urllib.parse.quote(model)}:generateContent"

                for use_schema in (True, False):
                    payload = (
                        build_blitz_payload(source_items, blitz_count, include_schema=use_schema)
                        if is_blitz
                        else build_gemini_payload(items, sys_inst, include_schema=use_schema)
                    )
                    req = urllib.request.Request(
                        url,
                        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                        headers={
                            "Content-Type": "application/json; charset=utf-8",
                            "x-goog-api-key": api_key,
                        },
                        method="POST",
                    )
                    try:
                        with urllib.request.urlopen(req, timeout=60) as resp:
                            resp_text = resp.read().decode("utf-8")
                            parsed = extract_json_from_candidate(json.loads(resp_text))
                            parsed["modelUsed"] = model
                            return self.send_json(200, parsed)
                    except urllib.error.HTTPError as http_err:
                        err_body = http_err.read().decode("utf-8", errors="replace")
                        try:
                            err_msg = json.loads(err_body).get("error", {}).get("message", err_body)
                        except Exception:
                            err_msg = err_body
                        last_error = (http_err.code, model, err_msg)
                        if http_err.code in (404, 429):
                            break
                        if http_err.code == 400 and use_schema:
                            continue
                        if http_err.code in (401, 403):
                            return self.send_json(
                                http_err.code,
                                {"error": f"Ошибка API ({http_err.code}): {err_msg}"},
                            )
                        break

            code, mdl, msg = last_error or (500, requested_model, "Неизвестная ошибка")
            self.send_json(code, {"error": f"Не удалось выполнить проверку ИИ ({mdl}): {msg}"})
        except Exception as exc:
            self.send_json(500, {"error": f"Внутренняя ошибка сервера: {exc}"})


if __name__ == "__main__":
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.ThreadingTCPServer(("", PORT), PortalRequestHandler) as httpd:
        print(f"Сервер запущен: http://localhost:{PORT}")
        httpd.serve_forever()
