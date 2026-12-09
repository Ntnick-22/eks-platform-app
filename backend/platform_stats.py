"""Live platform numbers for the public console page (/platform.html), read from Prometheus.

Prometheus itself is never exposed. This module runs a FIXED list of queries (nothing from the
request goes into PromQL) and returns plain numbers. Image names are cut down to the tag, so the
registry address (it carries the AWS account) never leaves the cluster.
"""

import json
import math
import re
import time
import urllib.parse
import urllib.request

ENVS = ("dev", "prod")
APPS = ("frontend", "backend")
CACHE_SECONDS = 30
QUERY_TIMEOUT_SECONDS = 2

# Kubernetes probes hit these every few seconds: counting them would show fake "traffic"
PROBES = "/api/(health|ready)"
SEL_PODS = 'namespace=~"dev|prod", container=~"frontend|backend"'
# "exported_endpoint": the app's own "endpoint" label is renamed by Prometheus at scrape time
SEL_HTTP = f'namespace=~"dev|prod", exported_endpoint!~"{PROBES}"'

QUERIES = {
    "images": f"count by (namespace, container, image) (kube_pod_container_info{{{SEL_PODS}}})",
    "ready": f"sum by (namespace, container) (kube_pod_container_status_ready{{{SEL_PODS}}})",
    "rpm": f"sum by (namespace) (rate(http_requests_total{{{SEL_HTTP}}}[5m])) * 60",
    "errors": (
        f'sum by (namespace) (rate(http_requests_total{{{SEL_HTTP}, status=~"5.."}}[5m]))'
        f" / sum by (namespace) (rate(http_requests_total{{{SEL_HTTP}}}[5m]))"
    ),
    "p95": (
        "histogram_quantile(0.95, sum by (namespace, le) "
        f"(rate(http_request_duration_seconds_bucket{{{SEL_HTTP}}}[5m])))"
    ),
    "nodes": "count(kube_node_info)",
    "awake_since": "min(kube_node_created)",
}

TAG = re.compile(r"^[0-9a-f]{7,40}$")  # images are tagged with the commit SHA

_cache = {"at": 0.0, "data": None}


def query(base_url, promql):
    url = f"{base_url}/api/v1/query?" + urllib.parse.urlencode({"query": promql})
    # S310: base_url is our own config (PROMETHEUS_URL), never user input
    with urllib.request.urlopen(url, timeout=QUERY_TIMEOUT_SECONDS) as resp:  # noqa: S310  # NOSONAR
        body = json.load(resp)
    return body["data"]["result"]


def number(value):
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(n) else n  # NaN (no traffic: 0 / 0) becomes None


def tag_of(image):
    tag = image.rsplit(":", 1)[-1] if ":" in image else ""
    return tag if TAG.match(tag) else None


def build(results):
    envs = {e: {a: {"version": None, "pods": 0} for a in APPS} for e in ENVS}
    best = {}  # during a release two versions run: report the one with the most pods
    for r in results["images"]:
        m = r["metric"]
        env, app, count = m.get("namespace"), m.get("container"), number(r["value"][1]) or 0
        tag = tag_of(m.get("image", ""))
        if env in envs and app in APPS and tag and count > best.get((env, app), 0):
            best[(env, app)] = count
            envs[env][app]["version"] = tag
    for r in results["ready"]:
        m = r["metric"]
        if m.get("namespace") in envs and m.get("container") in APPS:
            envs[m["namespace"]][m["container"]]["pods"] = int(number(r["value"][1]) or 0)

    for key, field, scale in (
        ("rpm", "requests_per_min", 1),
        ("errors", "error_pct", 100),
        ("p95", "p95_ms", 1000),
    ):
        for e in ENVS:
            envs[e][field] = 0.0 if key == "rpm" else None
        for r in results[key]:
            env, n = r["metric"].get("namespace"), number(r["value"][1])
            if env in envs and n is not None:
                envs[env][field] = round(n * scale, 1)

    def single(key):
        rows = results[key]
        return number(rows[0]["value"][1]) if rows else None

    nodes, awake = single("nodes"), single("awake_since")
    return {
        "available": True,
        "envs": envs,
        "cluster": {
            "nodes": int(nodes) if nodes else 0,
            "awake_since": int(awake) if awake else None,
        },
    }


def platform_stats(base_url, now=time.time):
    """Cached for 30 s. Prometheus down: the last good answer marked stale, or "unavailable"."""
    if not base_url:
        return {"available": False}
    t = now()
    if _cache["data"] and t - _cache["at"] < CACHE_SECONDS:
        return _cache["data"]
    try:
        data = build({k: query(base_url, q) for k, q in QUERIES.items()})
    except (OSError, ValueError, KeyError):  # timeout, refused, bad JSON, unexpected shape
        if _cache["data"]:
            return {**_cache["data"], "stale": True}
        return {"available": False}
    data["updated"] = int(t)
    _cache.update(at=t, data=data)
    return data
