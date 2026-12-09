import socket

import pytest

import app as backend


def register(client, name="Ada", email="ada@example.com", role="Engineer"):
    return client.post("/api/register", json={"name": name, "email": email, "role": role})


def test_health_reports_database_connected(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.get_json()["database"] == "connected"


def test_health_does_not_expose_db_host(client):
    # /api/health is public: it reports whether the database is reachable, never where it is
    r = client.get("/api/health")
    assert "db_host" not in r.get_json()


def test_health_reports_pod_name(client):
    # the pod name (with its ReplicaSet hash) tells stable and canary apart during a release
    assert client.get("/api/health").get_json()["pod"] == socket.gethostname()


def test_ready(client):
    assert client.get("/api/ready").status_code == 200


def test_register_creates_user(client):
    r = register(client)
    assert r.status_code == 201
    user = r.get_json()["user"]
    assert user["email"] == "ada@example.com"
    assert user["role"] == "Engineer"


def test_register_normalises_email(client):
    r = register(client, email="  ADA@Example.COM ")
    assert r.get_json()["user"]["email"] == "ada@example.com"


def test_register_requires_name_and_email(client):
    r = client.post("/api/register", json={"name": "Ada"})
    assert r.status_code == 400


def test_register_duplicate_email_is_409(client):
    register(client)
    r = register(client, name="Someone else")
    assert r.status_code == 409


def test_register_database_error_does_not_leak_details(client):
    # Longer than VARCHAR(100): Postgres rejects the INSERT. The client gets a generic error;
    # the real one (SQL, column types) belongs in the logs, not in the response
    r = register(client, name="x" * 101)
    assert r.status_code == 500
    assert r.get_json() == {"error": "Registration failed"}


def test_no_cors_headers_for_other_origins(client):
    # The frontend calls relative /api paths (same origin), so CORS is never needed. A foreign
    # origin must not be allowed to read API responses from a visitor's browser
    r = client.get("/api/health", headers={"Origin": "https://evil.example"})
    assert "Access-Control-Allow-Origin" not in r.headers


def test_list_users(client):
    register(client)
    register(client, name="Bob", email="bob@example.com")
    users = client.get("/api/users").get_json()["users"]
    assert {u["email"] for u in users} == {"ada@example.com", "bob@example.com"}


def test_stats(client):
    # Drill E (2026-10-07) broke this endpoint with a column typo; only a real database catches that
    register(client, role="Engineer")
    register(client, name="Bob", email="bob@example.com", role="Student")
    register(client, name="Cy", email="cy@example.com", role="Student")
    r = client.get("/api/stats")
    assert r.status_code == 200
    assert r.get_json() == {"total_users": 3, "today_users": 3, "total_roles": 2}


def test_delete_user(client):
    user_id = register(client).get_json()["user"]["id"]
    assert client.delete(f"/api/users/{user_id}").status_code == 200
    assert client.delete(f"/api/users/{user_id}").status_code == 404


# ── Database down: the Kubernetes probes rely on exactly this behaviour ──
# liveness (/api/health) must stay 200, or a DB outage would restart every pod;
# readiness (/api/ready) must fail, so the Service stops sending traffic to the pod.


@pytest.fixture
def db_down(client, monkeypatch):
    # Nothing listens on port 1: every new connection is refused at once (OperationalError)
    monkeypatch.setitem(backend.DB_CONFIG, "port", "1")
    return client


def test_health_stays_up_when_database_is_down(db_down):
    r = db_down.get("/api/health")
    assert r.status_code == 200
    assert r.get_json()["database"] == "disconnected"


def test_ready_fails_when_database_is_down(db_down):
    r = db_down.get("/api/ready")
    assert r.status_code == 503
    assert r.get_json() == {"error": "Database unavailable"}


def test_metrics_count_requests_by_route_template(client):
    client.get("/api/health")
    client.get("/api/does-not-exist")
    body = client.get("/metrics").get_data(as_text=True)
    assert 'http_requests_total{endpoint="/api/health",method="GET",status="200"}' in body
    assert 'endpoint="unmatched",method="GET",status="404"' in body
    assert 'http_request_duration_seconds_bucket{endpoint="/api/health"' in body


def test_metrics_scrapes_are_not_counted(client):
    client.get("/metrics")
    assert 'endpoint="/metrics"' not in client.get("/metrics").get_data(as_text=True)


# ── Fault injection (release drills): makes a version bad on purpose for the canary analysis ──


def test_faults_are_off_by_default():
    assert backend.read_fault_config({}) == (0.0, 0.0)


@pytest.mark.parametrize(
    "env",
    [{"FAULT_ERROR_RATE": "1.5"}, {"FAULT_ERROR_RATE": "-0.1"}, {"FAULT_LATENCY_SECONDS": "-1"}],
)
def test_fault_config_out_of_range_fails_at_startup(env):
    with pytest.raises(ValueError):
        backend.read_fault_config(env)


def test_fault_error_rate_fails_api_requests_and_counts_them(client, monkeypatch):
    monkeypatch.setattr(backend, "FAULT_ERROR_RATE", 1.0)
    r = client.get("/api/users")
    assert r.status_code == 500
    assert r.get_json() == {"error": "Injected fault"}
    body = client.get("/metrics").get_data(as_text=True)
    assert 'http_requests_total{endpoint="/api/users",method="GET",status="500"}' in body


def test_faults_never_touch_probes_or_metrics(client, monkeypatch):
    monkeypatch.setattr(backend, "FAULT_ERROR_RATE", 1.0)
    assert client.get("/api/health").status_code == 200
    assert client.get("/api/ready").status_code == 200
    assert client.get("/metrics").status_code == 200


def test_fault_latency_delays_api_requests(client, monkeypatch):
    sleeps = []
    monkeypatch.setattr(backend, "FAULT_LATENCY_SECONDS", 0.25)
    monkeypatch.setattr(backend.time, "sleep", sleeps.append)
    client.get("/api/users")
    client.get("/api/health")
    assert sleeps == [0.25]
