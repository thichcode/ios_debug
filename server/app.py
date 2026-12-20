import os
import secrets
import time
from pathlib import Path
from typing import Dict, List

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

TTL_SECONDS = int(os.getenv("IOS_DEBUG_TTL_SECONDS", "900"))  # 15 minutes
MAX_SESSIONS = int(os.getenv("IOS_DEBUG_MAX_SESSIONS", "100"))
MAX_BYTES = int(os.getenv("IOS_DEBUG_MAX_BYTES", str(25 * 1024 * 1024)))  # 25 MB

WEB_DIR = Path(os.getenv("IOS_DEBUG_WEB_DIR", str(Path(__file__).resolve().parent.parent / "web")))

app = FastAPI(title="iOS Debug Log Uploader")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)

# In-memory ephemeral store: session_id -> {"created_at": float, "files": [{"name": str, "text": str}]}
SESSIONS: Dict[str, dict] = {}


def _prune_sessions() -> None:
    now = time.time()
    expired = [sid for sid, data in SESSIONS.items() if now - data["created_at"] > TTL_SECONDS]
    for sid in expired:
        SESSIONS.pop(sid, None)
    while len(SESSIONS) >= MAX_SESSIONS:
        oldest_sid = min(SESSIONS, key=lambda k: SESSIONS[k]["created_at"])
        SESSIONS.pop(oldest_sid, None)


def _guess_filename(raw_text: str, fallback: str) -> str:
    if '"bug_type":"278"' in raw_text or '"log_version"' in raw_text:
        return "log-power-uploaded.session"
    if '"processes"' in raw_text and '"cpuTime"' in raw_text:
        return "JetsamEvent-uploaded.ips"
    if "CycleCount" in raw_text or "NominalChargeCapacity" in raw_text:
        return "Analytics-uploaded.ips"
    if '"bug_type":"202"' in raw_text:
        return "resource-uploaded.ips"
    return fallback


@app.get("/api/health")
def health() -> dict:
    _prune_sessions()
    return {"ok": True, "active_sessions": len(SESSIONS)}


@app.post("/api/upload")
async def upload_logs(request: Request) -> dict:
    _prune_sessions()
    content_type = (request.headers.get("content-type") or "").lower()
    uploaded_files: List[dict] = []
    total_bytes = 0

    if "multipart/form-data" in content_type:
        form = await request.form()
        for key, value in form.multi_items():
            if hasattr(value, "read"):
                raw = await value.read()
                total_bytes += len(raw)
                if total_bytes > MAX_BYTES:
                    raise HTTPException(status_code=413, detail="Tệp vượt quá giới hạn 25 MB")
                text = raw.decode("utf-8", errors="replace")
                name = getattr(value, "filename", None) or _guess_filename(text, f"{key}.ips")
                uploaded_files.append({"name": name, "text": text})
            elif isinstance(value, str) and value.strip():
                raw = value.encode("utf-8")
                total_bytes += len(raw)
                if total_bytes > MAX_BYTES:
                    raise HTTPException(status_code=413, detail="Tệp vượt quá giới hạn 25 MB")
                name = _guess_filename(value, f"{key}.ips")
                uploaded_files.append({"name": name, "text": value})
    else:
        raw = await request.body()
        if len(raw) > MAX_BYTES:
            raise HTTPException(status_code=413, detail="Tệp vượt quá giới hạn 25 MB")
        if raw:
            text = raw.decode("utf-8", errors="replace")
            hdr_name = request.headers.get("x-filename") or request.query_params.get("name")
            name = hdr_name or _guess_filename(text, "uploaded-log.ips")
            uploaded_files.append({"name": name, "text": text})

    if not uploaded_files:
        raise HTTPException(status_code=400, detail="Không nhận được dữ liệu tệp nào")

    sid = secrets.token_urlsafe(6)
    SESSIONS[sid] = {"created_at": time.time(), "files": uploaded_files}

    proto = request.headers.get("x-forwarded-proto") or request.url.scheme
    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
    base = f"{proto}://{host}".rstrip("/")

    return {
        "id": sid,
        "url": f"{base}/?id={sid}",
        "expires_in_seconds": TTL_SECONDS,
        "files": [{"name": f["name"], "size": len(f["text"])} for f in uploaded_files],
    }


@app.get("/api/session/{session_id}")
def get_session(session_id: str) -> dict:
    _prune_sessions()
    data = SESSIONS.get(session_id)
    if not data:
        raise HTTPException(status_code=404, detail="Phiên đã hết hạn hoặc không tồn tại")
    return {"id": session_id, "files": data["files"]}


@app.get("/")
def index() -> FileResponse:
    return FileResponse(WEB_DIR / "index.html")


app.mount("/", StaticFiles(directory=str(WEB_DIR), html=True), name="web")
