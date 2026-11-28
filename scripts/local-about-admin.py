#!/usr/bin/env python3
"""Local writer for the unpublished y2k preview.

Serves data/about.json, data/gpa.json, CV/transcript PDF uploads, homepage
portrait uploads, and a privacy-limited visitor log (IP, path, time) on
127.0.0.1:1316 so it cannot be reached from the network.
Writes only the local worktree. Does not talk to GitHub or the production Worker.
"""
from __future__ import annotations

import json
import re
import sys
import threading
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HOST = "127.0.0.1"
PORT = 1316
ROOT = Path(__file__).resolve().parent.parent
ABOUT = ROOT / "data" / "about.json"
# Keep the live log outside Hugo's watch dirs (data/, content/, static/, themes/, …)
# so a visit write cannot trigger live-reload.
VISITS = Path.home() / "Library/Application Support/taochin-y2k/visits.json"
LEGACY_VISITS = ROOT / "data" / "visits.json"
MAX_BODY = 256 * 1024
MAX_PDF = 5 * 1024 * 1024
MAX_IMAGE = 5 * 1024 * 1024
MAX_VISITS = 2000
GPA = ROOT / "data" / "gpa.json"
PORTRAIT = ROOT / "static" / "images" / "portrait.jpg"
PORTRAIT_REL = "images/portrait.jpg"
DOC_FILES = {
    "cv": ROOT / "static" / "files" / "cv.pdf",
    "transcript": ROOT / "static" / "files" / "transcript.pdf",
}
DOC_URLS = {
    "cv": "/files/cv.pdf",
    "transcript": "/files/transcript.pdf",
}
SHANGHAI = timezone(timedelta(hours=8))
VISITS_LOCK = threading.Lock()
SKIP_PATHS = ("/admin", "/write")

SCALAR_KEYS = (
    "name_zh",
    "name_en",
    "email",
    "email_alt",
    "location_zh",
    "location_en",
    "portrait",
    "bio",
    "bio_en",
)
EDU_KEYS = ("org", "detail", "when", "org_zh", "detail_zh", "when_zh")


def origin_ok(origin: str) -> bool:
    if not origin:
        return True
    return origin.startswith("http://127.0.0.1:") or origin.startswith("http://localhost:")


def text(s) -> str:
    if s is None:
        return ""
    return str(s)


def clean_list(raw, keys):
    if not isinstance(raw, list):
        return []
    out = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        row = {k: text(item.get(k)).strip() for k in keys}
        if any(row.values()):
            out.append(row)
    return out


def format_citation(item) -> str:
    if not isinstance(item, dict):
        return text(item).strip()
    direct = text(item.get("citation")).strip()
    if direct:
        return direct
    title = text(item.get("title")).strip()
    subtitle = text(item.get("subtitle")).strip()
    if subtitle:
        title = f"{title}: {subtitle}" if title else subtitle
    author = text(item.get("author")).strip()
    source = text(item.get("source")).strip()
    when = text(item.get("when")).strip()
    url = text(item.get("url")).strip()
    note = text(item.get("note")).strip()
    parts = []
    if author:
        parts.append(author + ",")
    if title:
        parts.append("“" + title + ",”")
    mid = ", ".join(p for p in (source, when) if p)
    if mid:
        parts.append(mid + ".")
    s = " ".join(parts)
    if s and not s.endswith("."):
        s += "."
    if url:
        s += " [Online]. Available: " + url
    if note:
        s += " " + note.rstrip(".") + "."
    return " ".join(s.split())


def clean_citations(raw):
    if not isinstance(raw, list):
        return []
    out = []
    for item in raw:
        if isinstance(item, str):
            c = item.strip()
        elif isinstance(item, dict):
            c = format_citation(item)
        else:
            continue
        if c:
            out.append({"citation": c})
    return out


def normalize(payload):
    if not isinstance(payload, dict):
        raise ValueError("body must be an object")
    src = payload.get("about", payload)
    if not isinstance(src, dict):
        raise ValueError("about must be an object")
    about = {k: text(src.get(k)).strip() if k not in ("bio", "bio_en") else text(src.get(k)).replace("\r\n", "\n") for k in SCALAR_KEYS}
    about["sample"] = bool(src.get("sample"))
    about["education"] = clean_list(src.get("education"), EDU_KEYS)
    about["projects"] = clean_citations(src.get("projects"))
    about["papers"] = clean_citations(src.get("papers"))
    return about


def dumps(obj) -> bytes:
    return (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def load_about():
    if not ABOUT.is_file():
        raise FileNotFoundError("data/about.json is missing")
    return json.loads(ABOUT.read_text(encoding="utf-8"))


def save_about(about):
    ABOUT.parent.mkdir(parents=True, exist_ok=True)
    tmp = ABOUT.with_name("about.json.tmp")
    tmp.write_bytes(dumps(about))
    tmp.replace(ABOUT)



def now_iso() -> str:
    return datetime.now(SHANGHAI).isoformat(timespec="seconds")


def clean_path(raw) -> str:
    path = text(raw).strip() or "/"
    if not path.startswith("/"):
        path = "/" + path
    path = re.sub(r"[\x00-\x1f\x7f]", "", path)
    if len(path) > 200:
        path = path[:200]
    if ".." in path or "//" in path[1:]:
        return "/"
    return path or "/"


def skip_path(path: str) -> bool:
    bare = path.rstrip("/") or "/"
    return bare in SKIP_PATHS or bare.startswith("/admin/") or bare.startswith("/write/")


def _read_visits_file(path: Path):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return []
    visits = data.get("visits") if isinstance(data, dict) else None
    return visits if isinstance(visits, list) else []


def migrate_legacy_visits():
    leftover_tmp = ROOT / "data" / "visits.json.tmp"
    if leftover_tmp.is_file():
        try:
            leftover_tmp.unlink()
        except Exception:
            pass
    if not LEGACY_VISITS.is_file():
        return
    VISITS.parent.mkdir(parents=True, exist_ok=True)
    legacy = _read_visits_file(LEGACY_VISITS)
    if VISITS.is_file():
        existing = _read_visits_file(VISITS)
        seen = {(e.get("ip"), e.get("path"), e.get("at")) for e in existing if isinstance(e, dict)}
        merged = existing + [e for e in legacy if isinstance(e, dict) and (e.get("ip"), e.get("path"), e.get("at")) not in seen]
        if len(merged) > MAX_VISITS:
            merged = merged[-MAX_VISITS:]
        tmp = VISITS.with_name("visits.json.tmp")
        tmp.write_bytes(dumps({"visits": merged}))
        tmp.replace(VISITS)
    elif legacy:
        try:
            LEGACY_VISITS.replace(VISITS)
        except Exception:
            VISITS.write_bytes(LEGACY_VISITS.read_bytes())
    try:
        LEGACY_VISITS.unlink()
    except Exception:
        pass


def load_visits():
    migrate_legacy_visits()
    if not VISITS.is_file():
        return {"visits": []}
    try:
        data = json.loads(VISITS.read_text(encoding="utf-8"))
    except Exception:
        return {"visits": []}
    visits = data.get("visits") if isinstance(data, dict) else None
    if not isinstance(visits, list):
        visits = []
    return {"visits": visits}


def save_visits(data):
    VISITS.parent.mkdir(parents=True, exist_ok=True)
    tmp = VISITS.with_name("visits.json.tmp")
    tmp.write_bytes(dumps(data))
    tmp.replace(VISITS)


def record_visit(ip: str, path: str):
    event = {"ip": ip or "", "path": path, "at": now_iso()}
    with VISITS_LOCK:
        data = load_visits()
        visits = data["visits"]
        visits.append(event)
        if len(visits) > MAX_VISITS:
            visits[:] = visits[-MAX_VISITS:]
        save_visits({"visits": visits})
    return event


def visits_payload():
    with VISITS_LOCK:
        visits = load_visits()["visits"]
    by = {}
    for ev in visits:
        if not isinstance(ev, dict):
            continue
        ip = text(ev.get("ip")).strip() or "(unknown)"
        at = text(ev.get("at"))
        row = by.setdefault(ip, {"ip": ip, "count": 0, "first": at, "last": at})
        row["count"] += 1
        if at and (not row["first"] or at < row["first"]):
            row["first"] = at
        if at and (not row["last"] or at > row["last"]):
            row["last"] = at
    summary = sorted(by.values(), key=lambda r: (-r["count"], r["ip"]))
    recent = list(reversed([ev for ev in visits if isinstance(ev, dict)][-100:]))
    return {
        "ok": True,
        "source": "local",
        "total": len(visits),
        "by_ip": summary,
        "recent": recent,
    }



DEFAULT_GPA_STATUS = "in progress · grades posted so far"
GPA_SCALE = 4.30


def default_gpa():
    return {
        "scale": GPA_SCALE,
        "cumulative": 3.97,
        "cumulative_credits": "111.5",
        "remark": "First-year grades were lower and later years improved.",
        "years": [
            {"label": "Year 1", "span": "2024–2025", "gpa": 3.83, "detail": "57 credits"},
            {"label": "Year 2", "span": "2025–2026", "gpa": 4.11, "detail": "46 credits"},
            {"label": "Year 3", "span": "2026–2027", "gpa": 4.16, "detail": "8.5 credits, 4 courses", "in_progress": True, "status": DEFAULT_GPA_STATUS},
        ],
    }


def _num(val, lo, hi, label):
    try:
        n = float(val)
    except (TypeError, ValueError):
        raise ValueError("%s must be a number" % label)
    if not (lo <= n <= hi):
        raise ValueError("%s must be between %s and %s" % (label, lo, hi))
    return n


def normalize_gpa(payload):
    if not isinstance(payload, dict):
        raise ValueError("body must be an object")
    src = payload.get("gpa") if isinstance(payload.get("gpa"), dict) else payload
    scale = _num(src.get("scale", GPA_SCALE), 4.3, 4.3, "scale")
    out = {
        "scale": GPA_SCALE,
        "cumulative": round(_num(src.get("cumulative"), 0, scale, "cumulative GPA"), 2),
        "cumulative_credits": text(src.get("cumulative_credits")).strip(),
        "remark": text(src.get("remark")).replace("\r\n", "\n").strip(),
        "years": [],
    }
    if not out["cumulative_credits"]:
        raise ValueError("cumulative credits are required")
    years = src.get("years")
    if not isinstance(years, list) or not years:
        raise ValueError("at least one year is required")
    if len(years) > 8:
        raise ValueError("too many years")
    for i, raw in enumerate(years):
        if not isinstance(raw, dict):
            raise ValueError("year %s must be an object" % (i + 1))
        in_progress = bool(raw.get("in_progress"))
        status = text(raw.get("status")).strip()
        if in_progress and not status:
            status = DEFAULT_GPA_STATUS
        year = {
            "label": text(raw.get("label")).strip(),
            "span": text(raw.get("span")).strip(),
            "gpa": round(_num(raw.get("gpa"), 0, scale, "year GPA"), 2),
            "detail": text(raw.get("detail")).strip(),
        }
        if not year["label"] or not year["span"] or not year["detail"]:
            raise ValueError("year %s needs a label, span, and credit detail" % (i + 1))
        if in_progress:
            year["in_progress"] = True
            year["status"] = status
        out["years"].append(year)
    return out


def load_gpa():
    if not GPA.is_file():
        return default_gpa()
    try:
        data = json.loads(GPA.read_text(encoding="utf-8"))
    except Exception:
        return default_gpa()
    return normalize_gpa(data)


def save_gpa(data):
    GPA.parent.mkdir(parents=True, exist_ok=True)
    tmp = GPA.with_name("gpa.json.tmp")
    tmp.write_bytes(dumps(data))
    tmp.replace(GPA)


def file_info(kind):
    path = DOC_FILES[kind]
    info = {"kind": kind, "url": DOC_URLS[kind], "path": "static/files/%s.pdf" % kind, "exists": path.is_file()}
    if path.is_file():
        st = path.stat()
        info["size"] = st.st_size
    return info


def is_pdf(data: bytes, content_type: str) -> bool:
    if not data.startswith(b"%PDF-"):
        return False
    ct = (content_type or "").split(";")[0].strip().lower()
    if ct and ct not in ("application/pdf", "application/octet-stream"):
        return False
    return True


def save_pdf(kind: str, data: bytes):
    dest = DOC_FILES[kind]
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".tmp")
    tmp.write_bytes(data)
    tmp.replace(dest)
    return file_info(kind)


def image_kind(data: bytes):
    if len(data) >= 3 and data[:3] == b"\xff\xd8\xff":
        return "jpeg"
    if len(data) >= 8 and data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def is_image(data: bytes, content_type: str) -> bool:
    kind = image_kind(data)
    if not kind:
        return False
    ct = (content_type or "").split(";")[0].strip().lower()
    allowed = {
        "jpeg": ("image/jpeg", "image/jpg", "application/octet-stream"),
        "png": ("image/png", "application/octet-stream"),
        "webp": ("image/webp", "application/octet-stream"),
    }
    if ct and ct not in allowed[kind]:
        return False
    return True


def portrait_info():
    info = {
        "kind": "portrait",
        "url": "/images/portrait.jpg",
        "path": "static/images/portrait.jpg",
        "rel": PORTRAIT_REL,
        "exists": PORTRAIT.is_file(),
    }
    if PORTRAIT.is_file():
        info["size"] = PORTRAIT.stat().st_size
    return info


def save_portrait(data: bytes):
    PORTRAIT.parent.mkdir(parents=True, exist_ok=True)
    tmp = PORTRAIT.with_name("portrait.jpg.tmp")
    tmp.write_bytes(data)
    tmp.replace(PORTRAIT)
    about = load_about()
    about["portrait"] = PORTRAIT_REL
    save_about(about)
    return portrait_info()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def _cors(self):
        origin = self.headers.get("Origin", "")
        if origin_ok(origin) and origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")

    def _send(self, code, obj, content_type="application/json; charset=utf-8"):
        body = dumps(obj) if not isinstance(obj, (bytes, bytearray)) else obj
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path in ("/api/health", "/health"):
            self._send(200, {"ok": True, "file": str(ABOUT), "gpa": str(GPA), "portrait": str(PORTRAIT), "visits": str(VISITS)})
            return
        if path == "/api/about":
            try:
                self._send(200, {"about": load_about()})
            except Exception as e:
                self._send(500, {"error": str(e)})
            return
        if path == "/api/visits":
            try:
                self._send(200, visits_payload())
            except Exception as e:
                self._send(500, {"error": str(e)})
            return
        if path == "/api/gpa":
            try:
                self._send(200, {"ok": True, "source": "local", "gpa": load_gpa()})
            except Exception as e:
                self._send(500, {"error": str(e)})
            return
        if path == "/api/documents":
            try:
                self._send(200, {"ok": True, "source": "local", "files": {k: file_info(k) for k in DOC_FILES}})
            except Exception as e:
                self._send(500, {"error": str(e)})
            return
        if path == "/api/portrait":
            try:
                self._send(200, {"ok": True, "source": "local", "file": portrait_info()})
            except Exception as e:
                self._send(500, {"error": str(e)})
            return
        self._send(404, {"error": "not found"})

    def _read_json(self):
        try:
            length = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            self._send(400, {"error": "bad content length"})
            return None
        if length > MAX_BODY:
            self._send(413, {"error": "payload too large"})
            return None
        raw = self.rfile.read(length) if length else b"{}"
        try:
            payload = json.loads(raw.decode("utf-8")) if raw else {}
        except Exception:
            self._send(400, {"error": "invalid json"})
            return None
        if payload is None:
            payload = {}
        if not isinstance(payload, dict):
            self._send(400, {"error": "body must be an object"})
            return None
        return payload

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if path == "/api/visits":
            payload = self._read_json()
            if payload is None:
                return
            page = clean_path(payload.get("path") or "/")
            if skip_path(page):
                self._send(200, {"ok": True, "skipped": True})
                return
            try:
                event = record_visit(self.client_address[0], page)
            except Exception as e:
                self._send(500, {"error": str(e)})
                return
            self._send(200, {"ok": True, "visit": event})
            return
        if path == "/api/gpa":
            payload = self._read_json()
            if payload is None:
                return
            try:
                gpa = normalize_gpa(payload)
                save_gpa(gpa)
            except ValueError as e:
                self._send(400, {"error": str(e)})
                return
            except Exception as e:
                self._send(500, {"error": str(e)})
                return
            self._send(200, {"ok": True, "source": "local", "gpa": gpa})
            return
        if path != "/api/about":
            self._send(404, {"error": "not found"})
            return
        payload = self._read_json()
        if payload is None:
            return
        try:
            about = normalize(payload)
            save_about(about)
        except ValueError as e:
            self._send(400, {"error": str(e)})
            return
        except Exception as e:
            self._send(500, {"error": str(e)})
            return
        self._send(200, {"ok": True, "about": about})

    def do_PUT(self):
        path = self.path.split("?", 1)[0]
        if path == "/api/gpa":
            payload = self._read_json()
            if payload is None:
                return
            try:
                gpa = normalize_gpa(payload)
                save_gpa(gpa)
            except ValueError as e:
                self._send(400, {"error": str(e)})
                return
            except Exception as e:
                self._send(500, {"error": str(e)})
                return
            self._send(200, {"ok": True, "source": "local", "gpa": gpa})
            return
        if path.startswith("/api/documents/"):
            kind = path.rsplit("/", 1)[-1]
            if kind not in DOC_FILES:
                self._send(404, {"error": "unknown document"})
                return
            try:
                length = int(self.headers.get("Content-Length") or "0")
            except ValueError:
                self._send(400, {"error": "bad content length"})
                return
            if length <= 0:
                self._send(400, {"error": "empty file"})
                return
            if length > MAX_PDF:
                self._send(413, {"error": "PDF too large (max 5 MB)"})
                return
            data = self.rfile.read(length)
            if not is_pdf(data, self.headers.get("Content-Type") or ""):
                self._send(400, {"error": "only a PDF file is accepted"})
                return
            try:
                info = save_pdf(kind, data)
            except Exception as e:
                self._send(500, {"error": str(e)})
                return
            self._send(200, {"ok": True, "source": "local", "file": info})
            return
        if path == "/api/portrait":
            try:
                length = int(self.headers.get("Content-Length") or "0")
            except ValueError:
                self._send(400, {"error": "bad content length"})
                return
            if length <= 0:
                self._send(400, {"error": "empty file"})
                return
            if length > MAX_IMAGE:
                self._send(413, {"error": "image too large (max 5 MB)"})
                return
            data = self.rfile.read(length)
            if not is_image(data, self.headers.get("Content-Type") or ""):
                self._send(400, {"error": "only JPEG, PNG, or WebP is accepted"})
                return
            # Stored path is portrait.jpg; the admin cropper uploads JPEG.
            if image_kind(data) != "jpeg":
                self._send(400, {"error": "please save a JPEG (the crop tool exports JPEG)"})
                return
            try:
                info = save_portrait(data)
            except Exception as e:
                self._send(500, {"error": str(e)})
                return
            self._send(200, {"ok": True, "source": "local", "file": info})
            return
        self._send(404, {"error": "not found"})


def main():
    if not ABOUT.is_file():
        sys.stderr.write("missing %s\n" % ABOUT)
        sys.exit(1)
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    sys.stderr.write("local about admin on http://%s:%s  (about %s, gpa %s, portrait %s, visits %s)\n" % (HOST, PORT, ABOUT, GPA, PORTRAIT, VISITS))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        sys.stderr.write("\nstopped\n")


if __name__ == "__main__":
    main()
