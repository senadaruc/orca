"""API mode: interactive Claude Code sessions on the credit pool's API keys.

Claude Code 2.1.332 takes the key its `apiKeyHelper` setting prints ahead of a
claude.ai login, runs the helper at start, and runs it again once its last
answer is older than CLAUDE_CODE_API_KEY_HELPER_TTL_MS (five minutes unless
set). Until then, and for the one request that finds the answer stale, it
keeps sending the key it has; a 401 or a change to its settings drops it at
once, a "credit balance is too low" refusal does not.

API mode points that helper at `grazr org key-helper`, which prints the active
organization's key, and moves the active organization on as the subscription
rotation moves accounts: when its estimate runs low, when Claude reports it
out of credits, and, when none is left, back to the subscription or to a stop.

This module keeps the per-host state in orgs.json under `api_mode`, and each
session's last-seen cost beside it. It reads no key and edits no settings:
grazr.py does both.
"""

import json
import os
from datetime import timedelta

import atomic
import orgs

FIELD = "api_mode"
SUBSCRIPTION, STOP = "subscription", "stop"
ON_EXHAUSTED = (SUBSCRIPTION, STOP)
USER, AUTO = "user", "auto"
ENTERED_BY = (USER, AUTO)

# Beside orgs.json, in the pool's owner-only directory.
SESSIONS = "api-sessions.json"   # {session id: {org, last_cost_usd, updated_at, unknown}}
BACKUP = "api-mode-backup.json"  # what `api-mode on` changed in settings.json, for `off`
SESSION_KEEP = timedelta(days=7)

TTL_ENV = "CLAUDE_CODE_API_KEY_HELPER_TTL_MS"
TTL_MS = 60000
# After a rotation Claude Code sends the old key until its answer is older than
# the TTL, and once more while the helper runs again. A refusal that soon is
# the old organization's, so it is booked there and moves nothing.
FAILURE_GRACE_SECONDS = 2 * TTL_MS // 1000 + 30


def mode(data):
    """This host's API mode, every field present. Another host's, as in a
    copied orgs.json, reads as off: API mode is per host and never merged."""
    raw = data.get(FIELD)
    if not isinstance(raw, dict) or raw.get("host_id") != data.get("host_id"):
        raw = {}

    def text(name):
        value = raw.get(name)
        return value if isinstance(value, str) and value else None

    return {
        "enabled": raw.get("enabled") is True,
        "since": text("since"),
        "active": text("active"),
        "on_exhausted": raw.get("on_exhausted") if raw.get("on_exhausted") in ON_EXHAUSTED else SUBSCRIPTION,
        "entered_by": raw.get("entered_by") if raw.get("entered_by") in ENTERED_BY else None,
        "allow_unattested": raw.get("allow_unattested") is True,
        "previous": text("previous"),
        "rotated_at": text("rotated_at"),
    }


def keep(data, state):
    """Write the state back under this host's id."""
    data[FIELD] = dict(state, host_id=data.get("host_id"))


def enabled(data):
    return mode(data)["enabled"]


def attested(record):
    return bool(record.get("auto_reload_attested_at"))


def candidates(data, now, allow_unattested):
    """The organizations interactive use may spend, best first, in the order
    `run` picks them. One with no attestation of no purchased credits and
    auto-reload off is left out unless allowed: an interactive session on it
    could be billed."""
    return [record for record in orgs.usable(data, now) if allow_unattested or attested(record)]


def skipped_unattested(data, now, allow_unattested):
    """The ready organizations API mode leaves out for want of an attestation."""
    if allow_unattested:
        return []
    return [record for record in orgs.usable(data, now) if not attested(record)]


def usable(data, record, now, allow_unattested):
    return record is not None and any(
        found["id"] == record["id"] for found in candidates(data, now, allow_unattested))


def following(data, now, allow_unattested, current):
    """The best organization other than `current` (an id or None), or None."""
    return next((record for record in candidates(data, now, allow_unattested) if record["id"] != current), None)


def why(data, record, now):
    """What keeps an organization out of interactive use, as "home is low"."""
    if record is None:
        return "the organization was removed"
    current = orgs.state(data, record, now)
    words = {
        orgs.LOW: "is low", orgs.EMPTY: "is out of credits", orgs.OVERDRAWN: "is overdrawn",
        orgs.DISABLED: "is turned off", orgs.NO_KEY: "has no key on this host",
        orgs.READY: "has no attestation of no purchased credits",
    }
    return "%s %s" % (record["label"], words[current])


def first_back(data, now, allow_unattested):
    """(when, record) for the organization that becomes usable first, or None:
    an empty one when its mark lapses, a low or overdrawn one at its renewal."""
    soonest = None
    for record in orgs.organizations(data):
        current = orgs.state(data, record, now)
        if current in (orgs.DISABLED, orgs.NO_KEY) or not (allow_unattested or attested(record)):
            continue
        if current == orgs.READY:
            when = now
        elif current == orgs.EMPTY and orgs.remaining(record, now) > orgs.reserve(record):
            when = orgs.empty_until(record, now)
        else:
            when = orgs.renewal_moment(record, now)
        if soonest is None or when < soonest[0]:
            soonest = (when, record)
    return soonest


# Each interactive session's cumulative cost, as its status line last said it.

def _sessions_path(state_dir):
    return os.path.join(state_dir, orgs.DIR, SESSIONS)


def load_sessions(state_dir, now):
    """{session id: entry}, less those not seen for SESSION_KEEP."""
    try:
        with open(_sessions_path(state_dir)) as handle:
            sessions = json.load(handle)
    except (OSError, ValueError):
        return {}
    if not isinstance(sessions, dict):
        return {}
    kept = {}
    for session, entry in sessions.items():
        seen = orgs.parse_time(entry.get("updated_at")) if isinstance(entry, dict) else None
        if seen is not None and now - seen < SESSION_KEEP:
            kept[session] = entry
    return kept


def save_sessions(state_dir, sessions):
    atomic.write(os.path.join(orgs.directory(state_dir), SESSIONS), json.dumps(sessions, sort_keys=True))


def forget_sessions(state_dir):
    try:
        os.unlink(_sessions_path(state_dir))
    except FileNotFoundError:
        pass


def book_session(data, state, sessions, session, cost, duration_ms, now):
    """Book what one session spent since its last status line, against the
    active organization (or, with none, the one it last spent). Returns
    [(record, USD or None)] for the ledger. `cost` is the session's cumulative
    total_cost_usd, None when the payload has none. A cost that went down
    (a new session reusing the id, /clear) is a new baseline, booked nowhere.

    A session first seen here is booked from zero when it began after API
    mode was turned on, by its own duration; one that began before carried
    subscription spend, so its first figure is only its baseline."""
    entry = sessions.get(session) if isinstance(sessions.get(session), dict) else {}
    target = orgs.by_id(data, state["active"]) or orgs.by_id(data, entry.get("org"))
    booked = []
    last = _amount(entry.get("last_cost_usd"))
    if cost is None:
        if target is not None:
            marker = [target["id"], orgs.cycle_start(target["renews_day"], now).isoformat()]
            if entry.get("unknown") != marker:
                orgs.book(data, target, None, now)
                booked.append((target, None))
                entry["unknown"] = marker
    else:
        if last is None:
            since = orgs.parse_time(state["since"])
            began = now - timedelta(milliseconds=duration_ms) if duration_ms is not None else None
            delta = cost if since is not None and began is not None and began >= since else orgs.exact(0)
        else:
            # Negative after a reset: nothing is booked, and the new figure is the baseline.
            delta = cost - last
        if delta > 0 and target is not None:
            orgs.book(data, target, delta, now)
            booked.append((target, delta))
        entry["last_cost_usd"] = float(cost)
    entry["org"] = target["id"] if target is not None else entry.get("org")
    entry["updated_at"] = orgs.iso(now)
    sessions[session] = entry
    return booked


def _amount(value):
    if value is None or isinstance(value, bool):
        return None
    try:
        return orgs.exact(value)
    except ValueError:
        return None


def payload_cost(payload):
    """(session id, cumulative cost or None, duration in ms or None) from a
    status-line payload, or None without a session id. Only these are read."""
    try:
        sent = json.loads(payload)
    except (ValueError, TypeError):
        return None
    if not isinstance(sent, dict):
        return None
    session = sent.get("session_id")
    if not isinstance(session, str) or not session:
        return None
    cost = sent.get("cost") if isinstance(sent.get("cost"), dict) else {}
    total = _amount(cost.get("total_cost_usd"))
    if total is not None and total < 0:
        total = None
    duration = cost.get("total_duration_ms")
    duration = duration if isinstance(duration, (int, float)) and not isinstance(duration, bool) and duration >= 0 \
        else None
    return session, total, duration


def report(data, now, helper_installed):
    """`pool.api_mode` of `status --json`, from the index alone."""
    state = mode(data)
    allow = state["allow_unattested"]
    active = orgs.by_id(data, state["active"]) if state["enabled"] else None
    after = following(data, now, allow, active["id"] if active else None)

    def named(record):
        return {"id": record["id"], "label": record["label"]} if record is not None else None

    return {
        "enabled": state["enabled"],
        "since": state["since"] if state["enabled"] else None,
        "active": named(active),
        "next": named(after),
        "on_exhausted": state["on_exhausted"],
        "entered_by": state["entered_by"] if state["enabled"] else None,
        "allow_unattested": allow,
        "skipped_unattested": [named(record) for record in skipped_unattested(data, now, allow)],
        "helper_installed": helper_installed,
        "paused_subscription_rotation": state["enabled"],
    }
