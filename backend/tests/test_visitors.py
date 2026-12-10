import pytest

import visitors

ADMIN = {"Authorization": "Bearer test-admin-token"}


@pytest.fixture
def admin(monkeypatch):
    monkeypatch.setenv("ADMIN_TOKEN", "test-admin-token")


def post(client, ip="203.0.113.7", **fields):
    body = {"name": "Ada", "role": "Engineer", "message": "Nice platform!", "public": True} | fields
    return client.post("/api/guestbook", json=body, headers={"X-Forwarded-For": ip})


def inbox(client):
    return client.get("/api/guestbook/inbox", headers=ADMIN).get_json()["messages"]


# ---------------------------------------------------------------- guestbook: posting
def test_new_message_waits_for_approval(client, admin):
    r = post(client)
    assert r.status_code == 201
    assert r.get_json() == {"status": "pending"}
    assert client.get("/api/guestbook").get_json()["messages"] == []  # not public yet
    assert inbox(client)[0]["message"] == "Nice platform!"


def test_approved_public_message_is_on_the_wall(client, admin):
    post(client)
    message_id = inbox(client)[0]["id"]
    assert client.post(f"/api/guestbook/{message_id}/approve", headers=ADMIN).status_code == 200
    wall = client.get("/api/guestbook").get_json()["messages"]
    assert [(m["name"], m["role"], m["message"]) for m in wall] == [
        ("Ada", "Engineer", "Nice platform!")
    ]
    assert "public" not in wall[0]
    assert "approved" not in wall[0]


def test_private_message_never_reaches_the_wall(client, admin):
    post(client, public=False)
    message_id = inbox(client)[0]["id"]
    client.post(f"/api/guestbook/{message_id}/approve", headers=ADMIN)
    assert client.get("/api/guestbook").get_json()["messages"] == []


def test_message_is_stored_as_plain_text(client, admin):
    # Escaping is the page's job (textContent); the API keeps exactly what was typed
    post(client, message="<script>alert(1)</script>")
    assert inbox(client)[0]["message"] == "<script>alert(1)</script>"


def test_text_is_trimmed(client, admin):
    post(client, name="  Ada  ", message="  hi  ")
    assert (inbox(client)[0]["name"], inbox(client)[0]["message"]) == ("Ada", "hi")


@pytest.mark.parametrize(
    ("fields", "error"),
    [
        ({"name": ""}, "name"),
        ({"name": "x" * 33}, "name"),
        ({"role": "Hacker"}, "role"),
        ({"message": "   "}, "message"),
        ({"message": "x" * 201}, "message"),
        ({"public": "yes"}, "public"),
    ],
)
def test_bad_messages_are_refused(client, fields, error):
    r = post(client, **fields)
    assert r.status_code == 400
    assert r.get_json()["error"].startswith(error)


def test_no_json_body_is_refused(client):
    assert client.post("/api/guestbook", data="hi").status_code == 400


def test_honeypot_looks_accepted_but_stores_nothing(client, admin):
    r = post(client, website="http://spam.example")
    assert r.status_code == 201
    assert inbox(client) == []


def test_three_messages_per_visitor_per_ten_minutes(client):
    for _ in range(3):
        assert post(client).status_code == 201
    r = post(client)
    assert r.status_code == 429
    assert r.headers["Retry-After"] == "600"
    assert post(client, ip="198.51.100.9").status_code == 201  # another visitor is not affected


def test_only_a_hash_of_the_ip_is_stored(client):
    post(client, ip="203.0.113.7")
    with visitors._connect() as conn, conn.cursor() as cur:
        cur.execute("SELECT visitor FROM rate_hits;")
        stored = cur.fetchone()[0]
    assert "203.0.113.7" not in stored
    assert len(stored) == 64  # sha256 hex


# ---------------------------------------------------------------- guestbook: admin
@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer wrong"}, ADMIN])
def test_admin_endpoints_hide_without_the_token(client, headers):
    # No ADMIN_TOKEN configured: even the "right" token gets 404
    assert client.get("/api/guestbook/inbox", headers=headers).status_code == 404
    assert client.post("/api/guestbook/1/approve", headers=headers).status_code == 404
    assert client.delete("/api/guestbook/1", headers=headers).status_code == 404


def test_wrong_token_is_refused(client, admin):
    post(client)
    assert (
        client.get("/api/guestbook/inbox", headers={"Authorization": "Bearer nope"}).status_code
        == 404
    )


def test_admin_deletes_a_message(client, admin):
    post(client)
    message_id = inbox(client)[0]["id"]
    assert client.delete(f"/api/guestbook/{message_id}", headers=ADMIN).status_code == 200
    assert inbox(client) == []
    assert client.delete(f"/api/guestbook/{message_id}", headers=ADMIN).status_code == 404


def test_approving_a_missing_message_is_404(client, admin):
    assert client.post("/api/guestbook/999/approve", headers=ADMIN).status_code == 404


# ---------------------------------------------------------------- game counters
def play(client, scenario="ship", event="started", ip="203.0.113.7"):
    return client.post(
        "/api/plays", json={"scenario": scenario, "event": event}, headers={"X-Forwarded-For": ip}
    )


def test_plays_are_counted_per_scenario_and_event(client):
    play(client)
    play(client, ip="198.51.100.9")
    play(client, event="finished")
    play(client, scenario="storage", event="failed")
    stats = client.get("/api/plays/stats").get_json()
    assert stats["ship"] == {"started": 2, "finished": 1, "failed": 0}
    assert stats["storage"]["failed"] == 1
    assert stats["incident"] == {"started": 0, "finished": 0, "failed": 0}


@pytest.mark.parametrize(
    "body", [{"scenario": "hack", "event": "started"}, {"scenario": "ship", "event": "won"}, {}]
)
def test_unknown_plays_are_refused(client, body):
    assert client.post("/api/plays", json=body).status_code == 400


def test_play_events_are_rate_limited(client):
    for _ in range(visitors.PLAY_LIMIT[0]):
        assert play(client).status_code == 204
    assert play(client).status_code == 429
    assert client.get("/api/plays/stats").get_json()["ship"]["started"] == visitors.PLAY_LIMIT[0]


def test_stats_can_be_cached_briefly(client):
    assert client.get("/api/plays/stats").headers["Cache-Control"] == "public, max-age=30"
