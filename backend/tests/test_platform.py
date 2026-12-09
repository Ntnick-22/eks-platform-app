import json
import urllib.error

import pytest

import platform_stats as ps

ECR = "123456789012.dkr.ecr.eu-west-1.amazonaws.com/myeks"  # a fake account, as in real images


def row(value, **metric):
    return {"metric": metric, "value": [0, str(value)]}


ANSWERS = {
    "images": [
        row(2, namespace="prod", container="backend", image=f"{ECR}/backend:861b355"),
        row(1, namespace="prod", container="backend", image=f"{ECR}/backend:12a191c"),
        row(2, namespace="prod", container="frontend", image=f"{ECR}/frontend:85b59cd"),
        row(1, namespace="dev", container="backend", image=f"{ECR}/backend:latest"),
    ],
    "ready": [
        row(2, namespace="prod", container="backend"),
        row(1, namespace="dev", container="backend"),
    ],
    "rpm": [row(12.345, namespace="prod")],
    "errors": [row("NaN", namespace="dev"), row(0.0123, namespace="prod")],
    "p95": [row(0.0456, namespace="prod")],
    "nodes": [row(3)],
    "awake_since": [row(1796810639)],
}


@pytest.fixture(autouse=True)
def empty_cache():
    ps._cache.update(at=0.0, data=None)


@pytest.fixture
def prometheus(monkeypatch):
    calls = []

    def fake_query(base_url, promql):
        calls.append(promql)
        key = next(k for k, q in ps.QUERIES.items() if q == promql)
        return ANSWERS[key]

    monkeypatch.setattr(ps, "query", fake_query)
    return calls


def test_reports_versions_pods_and_traffic(prometheus):
    data = ps.platform_stats("http://prom", now=lambda: 1000)
    prod, dev = data["envs"]["prod"], data["envs"]["dev"]
    assert data["available"] is True and data["updated"] == 1000
    assert prod["backend"] == {"version": "861b355", "pods": 2}  # the version with most pods
    assert prod["frontend"]["version"] == "85b59cd"
    assert prod["requests_per_min"] == 12.3
    assert prod["error_pct"] == 1.2
    assert prod["p95_ms"] == 45.6
    assert dev["requests_per_min"] == 0.0 and dev["error_pct"] is None  # no traffic: 0 / 0
    assert data["cluster"] == {"nodes": 3, "awake_since": 1796810639}


def test_never_leaks_the_registry_or_odd_tags(prometheus):
    data = ps.platform_stats("http://prom")
    assert "dkr.ecr" not in json.dumps(data) and "123456789012" not in json.dumps(data)
    assert data["envs"]["dev"]["backend"]["version"] is None  # ":latest" is not a commit


def test_cached_for_30_seconds(prometheus):
    ps.platform_stats("http://prom", now=lambda: 1000)
    ps.platform_stats("http://prom", now=lambda: 1029)
    assert len(prometheus) == len(ps.QUERIES)
    ps.platform_stats("http://prom", now=lambda: 1031)
    assert len(prometheus) == 2 * len(ps.QUERIES)


def test_unavailable_without_prometheus_url():
    assert ps.platform_stats("") == {"available": False}


def down(base_url, promql):
    raise urllib.error.URLError("timed out")


def test_unavailable_when_prometheus_is_down(monkeypatch):
    monkeypatch.setattr(ps, "query", down)
    assert ps.platform_stats("http://prom") == {"available": False}


def test_last_good_answer_marked_stale(prometheus, monkeypatch):
    ps.platform_stats("http://prom", now=lambda: 1000)
    monkeypatch.setattr(ps, "query", down)
    data = ps.platform_stats("http://prom", now=lambda: 2000)
    assert data["stale"] is True and data["envs"]["prod"]["backend"]["version"] == "861b355"


def test_query_reads_prometheus_json(monkeypatch):
    class Resp:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return b'{"data": {"result": [1]}}'

    seen = {}

    def fake_urlopen(url, timeout):
        seen.update(url=url, timeout=timeout)
        return Resp()

    monkeypatch.setattr(ps.urllib.request, "urlopen", fake_urlopen)
    assert ps.query("http://prom:9090", "up") == [1]
    assert seen == {"url": "http://prom:9090/api/v1/query?query=up", "timeout": 2}


def test_route(client, monkeypatch):
    monkeypatch.delenv("PROMETHEUS_URL", raising=False)
    resp = client.get("/api/platform")
    assert resp.status_code == 200 and resp.get_json() == {"available": False}
    assert resp.headers["Cache-Control"] == "public, max-age=30"
