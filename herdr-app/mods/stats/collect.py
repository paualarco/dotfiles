#!/usr/bin/env python3
"""Collects stats for the stats Herdr mod and prints one JSON object.

  collect.py system   -> CPU, memory, load, battery, uptime (fast)
  collect.py claude   -> Claude Code token usage from ~/.claude/projects (cached per file)
"""
import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

STATE = Path(os.path.expanduser("~/.config/herdr-app/data/stats-cache-v2.json"))

# Anthropic API list prices, $ per million tokens:
# (input, output, cache write 5m, cache write 1h, cache read). From the claude-api skill, cached 2026-11-03.
PRICES = {
    "claude-opus-5-5": (4.00, 20.00, 5.00, 8.00, 0.20),
    "claude-sonnet-5-5": (2.00, 10.00, 2.50, 4.00, 0.10),
    "claude-haiku-5-5": (0.10, 0.50, 0.125, 0.20, 0.01),
    "claude-fable-5-2": (8.00, 40.00, 10.00, 16.00, 0.20),
}


def cost(model, inp, out, w5m, w1h, read, speed):
    p = PRICES.get(model)
    if not p:
        return None
    c = (inp * p[0] + out * p[1] + w5m * p[2] + w1h * p[3] + read * p[4]) / 1e6
    return c * 2 if speed == "fast" else c
PROJECTS = Path(os.path.expanduser("~/.claude/projects"))


def sh(*args):
    try:
        return subprocess.run(args, capture_output=True, text=True, timeout=10).stdout
    except Exception:
        return ""


def system():
    out = {}
    top = sh("top", "-l", "2", "-n", "0", "-s", "1")
    cpu = re.findall(r"CPU usage: ([\d.]+)% user, ([\d.]+)% sys", top)
    if cpu:
        u, s = map(float, cpu[-1])
        out["cpu"] = round(u + s, 1)
    total = int(sh("sysctl", "-n", "hw.memsize").strip() or 0)
    vm = sh("vm_stat")
    page = int((re.search(r"page size of (\d+)", vm) or [0, 16384])[1])
    pages = {k: int(v) for k, v in re.findall(r"Pages ([\w ]+?):\s+(\d+)\.", vm)}
    used = (pages.get("active", 0) + pages.get("wired down", 0) + pages.get("occupied by compressor", 0)) * page
    if total:
        out["mem_used_gb"] = round(used / 2**30, 1)
        out["mem_total_gb"] = round(total / 2**30)
        out["mem_pct"] = round(100 * used / total)
    load = sh("sysctl", "-n", "vm.loadavg").strip().strip("{} ").split()
    if load:
        out["load"] = [float(x) for x in load[:3]]
    out["cores"] = int(sh("sysctl", "-n", "hw.ncpu").strip() or 0)
    batt = sh("pmset", "-g", "batt")
    m = re.search(r"(\d+)%; ([\w ]+);", batt)
    if m:
        out["battery"] = int(m[1])
        out["battery_state"] = m[2].strip()
        out["on_ac"] = "AC Power" in batt
    boot = re.search(r"sec = (\d+)", sh("sysctl", "-n", "kern.boottime"))
    if boot:
        out["uptime_s"] = int(time.time()) - int(boot[1])
    return out


def parse_file(path):
    """Returns per-message usage rows: [epoch_s, model, in, out, cache_read, cache_write, key]."""
    rows = []
    with open(path, "r", errors="ignore") as f:
        for line in f:
            if '"usage"' not in line or '"assistant"' not in line:
                continue
            try:
                d = json.loads(line)
            except ValueError:
                continue
            m = d.get("message") or {}
            u = m.get("usage")
            if not u or d.get("type") != "assistant":
                continue
            try:
                ts = datetime.fromisoformat(d["timestamp"].replace("Z", "+00:00")).timestamp()
            except Exception:
                continue
            key = f'{m.get("id")}:{d.get("requestId")}'
            cc = u.get("cache_creation") or {}
            w1h = cc.get("ephemeral_1h_input_tokens", 0)
            w5m = cc.get("ephemeral_5m_input_tokens", u.get("cache_creation_input_tokens", 0) - w1h)
            c = cost(m.get("model"), u.get("input_tokens", 0), u.get("output_tokens", 0), w5m, w1h,
                     u.get("cache_read_input_tokens", 0), u.get("speed"))
            rows.append([
                int(ts), m.get("model") or "?",
                u.get("input_tokens", 0), u.get("output_tokens", 0),
                u.get("cache_read_input_tokens", 0), u.get("cache_creation_input_tokens", 0),
                key, d.get("sessionId") or "", c,
            ])
    return rows


def claude():
    now = time.time()
    since = now - 7 * 86400
    try:
        cache = json.loads(STATE.read_text())
    except Exception:
        cache = {}
    fresh = {}
    rows = []
    for p in PROJECTS.rglob("*.jsonl"):
        try:
            st = p.stat()
        except OSError:
            continue
        if st.st_mtime < since:
            continue
        sig = f"{st.st_mtime_ns}:{st.st_size}"
        hit = cache.get(str(p))
        if hit and hit["sig"] == sig:
            r = hit["rows"]
        else:
            r = [x for x in parse_file(p) if x[0] >= since]
        fresh[str(p)] = {"sig": sig, "rows": r}
        rows.extend(r)
    STATE.parent.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(fresh))

    seen = set()
    uniq = []
    for r in rows:
        if r[6] in seen:
            continue
        seen.add(r[6])
        uniq.append(r)

    local_midnight = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0).timestamp()

    def total(rs):
        return {
            "input": sum(r[2] for r in rs), "output": sum(r[3] for r in rs),
            "cache_read": sum(r[4] for r in rs), "cache_write": sum(r[5] for r in rs),
            "messages": len(rs), "sessions": len({r[7] for r in rs}),
            "cost": round(sum(r[8] or 0 for r in rs), 2),
            "unpriced": sum(1 for r in rs if r[8] is None),
        }

    today = [r for r in uniq if r[0] >= local_midnight]
    last5h = [r for r in uniq if r[0] >= now - 5 * 3600]
    hours = [0] * 24
    for r in today:
        hours[datetime.fromtimestamp(r[0]).hour] += r[3]
    days = []
    for i in range(6, -1, -1):
        start = local_midnight - i * 86400
        days.append(sum(r[3] for r in uniq if start <= r[0] < start + 86400))
    models = {}
    for r in today:
        models[r[1]] = models.get(r[1], 0) + r[3]
    return {
        "today": total(today), "last5h": total(last5h), "week": total(uniq),
        "hours_output": hours, "days_output": days,
        "days_cost": [round(sum(r[8] or 0 for r in uniq if local_midnight - i * 86400 <= r[0] < local_midnight - (i - 1) * 86400), 2)
                      for i in range(6, -1, -1)],
        "models_today": sorted(models.items(), key=lambda kv: -kv[1]),
        "updated": int(now),
    }


if __name__ == "__main__":
    what = sys.argv[1] if len(sys.argv) > 1 else "system"
    print(json.dumps(system() if what == "system" else claude()))
