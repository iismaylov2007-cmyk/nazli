import http.server
import json
import os
import re
import socketserver
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

PORT = int(os.environ.get("PORT", "8080"))
ROOT_DIR = Path(__file__).resolve().parent
PUBLIC_TESTS_DIR = ROOT_DIR / "public_tests"
PUBLIC_TESTS_DIR.mkdir(exist_ok=True)

DEFAULT_API_KEY = os.environ.get("GEMINI_API_KEY", "")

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
]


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


class PortalRequestHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def send_json(self, status_code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_POST(self):
        parsed_path = urllib.parse.urlparse(self.path).path
        length = int(self.headers.get("Content-Length", "0"))
        raw_body = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"

        if parsed_path == "/api/grade":
            self.handle_grade(raw_body)
        elif parsed_path == "/api/local-publish":
            self.handle_local_publish(raw_body)
        else:
            self.send_json(404, {"error": "Endpoint not found"})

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
            sys_inst = body.get("systemInstruction") or DEFAULT_SYSTEM_INSTRUCTION
            items = body.get("items") or []
            if not items:
                return self.send_json(400, {"error": "Нет ответов для проверки."})

            models_to_try = [requested_model] + [
                m for m in FALLBACK_MODELS if m != requested_model
            ]
            last_error = None

            for model in models_to_try:
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{urllib.parse.quote(model)}:generateContent"

                for use_schema in (True, False):
                    payload = build_gemini_payload(items, sys_inst, include_schema=use_schema)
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
                        if http_err.code == 404:
                            break
                        if http_err.code == 400 and use_schema:
                            continue
                        if http_err.code in (401, 403, 429):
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
