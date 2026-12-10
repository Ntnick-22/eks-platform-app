"""What visitors of the console page can do: leave a message (guestbook) and play the game.

Guestbook: messages are stored as plain text and shown only after the owner approves them
(admin endpoints, token from a Kubernetes Secret). "Private" messages are never shown at all.
No email or other contact field: nothing personal is stored except what visitors type.
Play counters: counts only, per scenario and event. The player's commands are never stored.
Abuse limits: per-visitor rate limits kept in Postgres (several backend pods share them). The
visitor is identified by a keyed hash of their IP, never the IP itself (an IP is personal data).
"""

import hashlib
import hmac
import os

from flask import Blueprint, jsonify, request
from psycopg2.extras import RealDictCursor

bp = Blueprint("visitors", __name__)

NAME_MAX = 32
MESSAGE_MAX = 200
ROLES = ("Recruiter", "Engineer", "Student", "Just curious")
SCENARIOS = ("ship", "launch", "storage", "incident")
EVENTS = ("started", "finished", "failed")
WALL_SIZE = 50

# (requests allowed, per seconds) per visitor
POST_LIMIT = (3, 600)  # 3 messages per 10 minutes
PLAY_LIMIT = (30, 600)  # a full game sends 2 events: 15 games per 10 minutes

TABLES = """
CREATE TABLE IF NOT EXISTS guestbook (
    id SERIAL PRIMARY KEY,
    name VARCHAR(32) NOT NULL,
    role VARCHAR(20) NOT NULL,
    message VARCHAR(200) NOT NULL,
    public BOOLEAN NOT NULL,
    approved BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS play_counts (
    scenario VARCHAR(20) NOT NULL,
    event VARCHAR(10) NOT NULL,
    n BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (scenario, event)
);
CREATE TABLE IF NOT EXISTS rate_hits (
    visitor CHAR(64) NOT NULL,
    action VARCHAR(20) NOT NULL,
    at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rate_hits_lookup ON rate_hits (visitor, action, at);
"""


def create_tables(cur):
    cur.execute(TABLES)


# The connection factory comes from app.py (one place reads the DB config)
_connect = None


def init(connect):
    global _connect  # noqa: PLW0603  # set once at startup, read by every request
    _connect = connect


def visitor_id():
    """Keyed hash of the client IP. Behind the ALB, request.remote_addr is the real client
    (app.py applies ProxyFix for the ALB's X-Forwarded-For). The key is IP_HASH_KEY if set,
    else the database password: secret, and the same on every pod."""
    key = (os.getenv("IP_HASH_KEY") or os.environ["POSTGRES_PASSWORD"]).encode()
    ip = (request.remote_addr or "unknown").encode()
    return hmac.new(key, ip, hashlib.sha256).hexdigest()


def over_limit(cur, action, limit):
    """Record this hit; True if the visitor already used up the limit (the hit is not counted)."""
    allowed, seconds = limit
    who = visitor_id()
    cur.execute("DELETE FROM rate_hits WHERE at < now() - interval '1 day';")
    cur.execute(
        "SELECT count(*) FROM rate_hits WHERE visitor = %s AND action = %s"
        " AND at > now() - make_interval(secs => %s);",
        (who, action, seconds),
    )
    if cur.fetchone()[0] >= allowed:
        return True
    cur.execute("INSERT INTO rate_hits (visitor, action) VALUES (%s, %s);", (who, action))
    return False


def too_many(seconds):
    return (
        jsonify({"error": "Too many requests, try again later"}),
        429,
        {"Retry-After": str(seconds)},
    )


# ---------------------------------------------------------------- guestbook (public)
@bp.get("/api/guestbook")
def wall():
    with _connect() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute(
            "SELECT id, name, role, message, created_at FROM guestbook"
            " WHERE public AND approved ORDER BY created_at DESC LIMIT %s;",
            (WALL_SIZE,),
        )
        messages = cur.fetchall()
    return jsonify({"messages": messages})


def read_message(data):
    """(fields, None) or (None, error message)."""
    name = str(data.get("name") or "").strip()
    role = str(data.get("role") or "").strip()
    message = str(data.get("message") or "").strip()
    public = data.get("public", True)
    if not name or len(name) > NAME_MAX:
        return None, f"name: 1 to {NAME_MAX} characters"
    if role not in ROLES:
        return None, f"role: one of {', '.join(ROLES)}"
    if not message or len(message) > MESSAGE_MAX:
        return None, f"message: 1 to {MESSAGE_MAX} characters"
    if not isinstance(public, bool):
        return None, "public: true or false"
    return {"name": name, "role": role, "message": message, "public": public}, None


@bp.post("/api/guestbook")
def post_message():
    data = request.get_json(silent=True) or {}
    # Honeypot: a field people never see. Bots fill it; they get the normal answer, nothing is stored.
    if data.get("website"):
        return jsonify({"status": "pending"}), 201
    fields, error = read_message(data)
    if error:
        return jsonify({"error": error}), 400
    with _connect() as conn:
        with conn.cursor() as cur:
            if over_limit(cur, "guestbook", POST_LIMIT):
                conn.commit()
                return too_many(POST_LIMIT[1])
            cur.execute(
                "INSERT INTO guestbook (name, role, message, public) VALUES (%s, %s, %s, %s);",
                (fields["name"], fields["role"], fields["message"], fields["public"]),
            )
        conn.commit()
    return jsonify({"status": "pending"}), 201


# ---------------------------------------------------------------- guestbook (admin)
def is_admin():
    """Bearer token = ADMIN_TOKEN. No ADMIN_TOKEN set → admin endpoints are off for everyone."""
    token = os.getenv("ADMIN_TOKEN", "")
    given = request.headers.get("Authorization", "").removeprefix("Bearer ")
    return bool(token) and hmac.compare_digest(given.encode(), token.encode())


def not_found():
    # Admin endpoints answer like a missing page, so they do not advertise themselves
    return jsonify({"error": "Not found"}), 404


@bp.get("/api/guestbook/inbox")
def inbox():
    if not is_admin():
        return not_found()
    with _connect() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute(
            "SELECT id, name, role, message, public, approved, created_at FROM guestbook"
            " WHERE NOT approved ORDER BY created_at;"
        )
        messages = cur.fetchall()
    return jsonify({"messages": messages})


@bp.post("/api/guestbook/<int:message_id>/approve")
def approve(message_id):
    if not is_admin():
        return not_found()
    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "UPDATE guestbook SET approved = TRUE WHERE id = %s RETURNING id;", (message_id,)
            )
            done = cur.fetchone()
        conn.commit()
    return (jsonify({"status": "approved"}), 200) if done else not_found()


@bp.delete("/api/guestbook/<int:message_id>")
def delete(message_id):
    if not is_admin():
        return not_found()
    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM guestbook WHERE id = %s RETURNING id;", (message_id,))
            done = cur.fetchone()
        conn.commit()
    return (jsonify({"status": "deleted"}), 200) if done else not_found()


# ---------------------------------------------------------------- game play counters
@bp.post("/api/plays")
def play():
    data = request.get_json(silent=True) or {}
    scenario, event = data.get("scenario"), data.get("event")
    if scenario not in SCENARIOS or event not in EVENTS:
        return jsonify(
            {"error": f"scenario: {', '.join(SCENARIOS)} · event: {', '.join(EVENTS)}"}
        ), 400
    with _connect() as conn:
        with conn.cursor() as cur:
            if over_limit(cur, "plays", PLAY_LIMIT):
                conn.commit()
                return too_many(PLAY_LIMIT[1])
            cur.execute(
                "INSERT INTO play_counts (scenario, event, n) VALUES (%s, %s, 1)"
                " ON CONFLICT (scenario, event) DO UPDATE SET n = play_counts.n + 1;",
                (scenario, event),
            )
        conn.commit()
    return "", 204


@bp.get("/api/plays/stats")
def play_stats():
    stats = {s: dict.fromkeys(EVENTS, 0) for s in SCENARIOS}
    with _connect() as conn, conn.cursor() as cur:
        cur.execute("SELECT scenario, event, n FROM play_counts;")
        for scenario, event, n in cur.fetchall():
            if scenario in stats and event in EVENTS:
                stats[scenario][event] = n
    return jsonify(stats), 200, {"Cache-Control": "public, max-age=30"}
