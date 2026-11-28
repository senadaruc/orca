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

A session's cost comes from one of two figures, both Claude Code's own
cumulative total for the session: the status line's cost.total_cost_usd,
after every message, and the cost-state record it writes to the transcript
when the session's process ends (and at /clear, and on a resume, which
restores the total from it). Headless `claude -p` and stream-json SDK
sessions run no status line, so for them the Stop, SessionStart and
SessionEnd hooks note which organization each turn ran on and book the
transcript's figure when it appears, split over those turns. A stream-json
client that reads the `result` message each turn ends with (Orca's chats)
can pass its total_cost_usd, the same running figure, to `session-cost`,
which books it at once instead of when the process ends. All three paths
share one baseline per session, so none books what another did.
"""

import json
import os
from datetime import datetime, timedelta, timezone
from decimal import ROUND_HALF_UP

import atomic
import orgrun
import orgs

FIELD = "api_mode"
SUBSCRIPTION, STOP = "subscription", "stop"
ON_EXHAUSTED = (SUBSCRIPTION, STOP)
USER, AUTO = "user", "auto"
ENTERED_BY = (USER, AUTO)

# Beside orgs.json, in the pool's owner-only directory.
# {session id: {org, last_cost_usd, updated_at, unknown, statusline, transcript, scanned, pending, ended_at,
#  started_at}}
SESSIONS = "api-sessions.json"
BACKUP = "api-mode-backup.json"  # what `api-mode on` changed in settings.json, for `off`
SESSION_KEEP = timedelta(days=7)
# Claude writes the transcript's figure before its SessionEnd hook runs, as
# far as 2.1.332 shows; turns still waiting this long after it never get one.
ENDED_GRACE = timedelta(minutes=10)
STOP, SESSION_START, SESSION_END = "Stop", "SessionStart", "SessionEnd"
# A process that starts on a session; "clear" starts a new session id, "compact" keeps the process.
NEW_PROCESS = ("startup", "resume")
# Above any session's real running total; a figure past it is a client's mistake.
STREAM_COST_CEILING = 1000000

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
    """{session id: entry}, less those not seen for SESSION_KEEP. One with
    turns still waiting for a figure stays, for settle_sessions to book."""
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
        if seen is not None and (now - seen < SESSION_KEEP or _pending(entry)):
            kept[session] = entry
    return kept


def waiting(state_dir, now):
    """Whether a session has turns waiting for a figure; read without the lock."""
    return any(_pending(entry) for entry in load_sessions(state_dir, now).values())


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
        # Its status line books every turn from here, so its hooks note none.
        entry["statusline"] = True
        entry.pop("pending", None)
    entry["org"] = target["id"] if target is not None else entry.get("org")
    entry["updated_at"] = orgs.iso(now)
    sessions[session] = entry
    return booked


# Sessions with no status line: what their hooks say.

def hook_payload(payload):
    """(event, session id, transcript path or None, source) of a Stop,
    SessionStart or SessionEnd hook payload, or None. Only these are read."""
    try:
        sent = json.loads(payload)
    except (ValueError, TypeError):
        return None
    if not isinstance(sent, dict) or sent.get("hook_event_name") not in (STOP, SESSION_START, SESSION_END):
        return None
    session = sent.get("session_id")
    if not isinstance(session, str) or not session:
        return None
    transcript = sent.get("transcript_path")
    transcript = transcript if isinstance(transcript, str) and transcript.endswith(".jsonl") else None
    source = sent.get("source") if isinstance(sent.get("source"), str) else None
    return sent["hook_event_name"], session, transcript, source


def book_hook(data, state, sessions, event, session, transcript, source, now):
    """One hook of one session: book a figure Claude wrote to its transcript
    since the last look, then note what the event says. Returns [(record,
    USD or None, ledger source, session id)].

    A Stop notes a turn on the active organization. A process that starts on
    the session finds its last figure as the baseline, when it is the first
    word of the session here, and books the turns of a process before it
    that ended without a figure (killed) as unknown. A SessionEnd with
    turns still waiting starts their grace, or books them as unknown at once
    when there is no transcript to write a figure to."""
    entry = sessions.get(session) if isinstance(sessions.get(session), dict) else {}
    first = not entry
    if transcript and entry.get("transcript") != transcript:
        entry.update(transcript=transcript, scanned=0)
    booked = []
    figure = read_figure(entry, session)
    if figure is not None:
        booked += _book_figure(data, state, entry, figure, now, baseline=first and event == SESSION_START)
    if event == STOP and not entry.get("statusline"):
        target = orgs.by_id(data, state["active"])
        if target is not None:
            pending = _pending(entry)
            pending[target["id"]] = pending.get(target["id"], 0) + 1
            entry.update(pending=pending, org=target["id"])
        entry.pop("ended_at", None)
    elif event == SESSION_START and source in NEW_PROCESS:
        booked += _book_unknown(data, entry, now)
        entry.pop("ended_at", None)
        # A process begun in API mode: its running total holds no subscription spend.
        entry["started_at"] = orgs.iso(now)
    elif event == SESSION_END and _pending(entry):
        if not entry.get("transcript") or not os.path.exists(entry["transcript"]):
            booked += _book_unknown(data, entry, now)
        else:
            entry["ended_at"] = orgs.iso(now)
    entry["updated_at"] = orgs.iso(now)
    sessions[session] = entry
    return [found + (session,) for found in booked]


def stream_payload(payload):
    """(session id, cumulative cost) of what a stream-json client sends to
    `session-cost`, {"session_id": ID, "total_cost_usd": USD}, or None."""
    try:
        sent = json.loads(payload)
    except (ValueError, TypeError):
        return None
    if not isinstance(sent, dict):
        return None
    session = sent.get("session_id")
    if not isinstance(session, str) or not 0 < len(session) <= 200 or not session.isprintable():
        return None
    cost = sent.get("total_cost_usd")
    if not isinstance(cost, (int, float)) or isinstance(cost, bool) or not 0 <= cost < STREAM_COST_CEILING:
        return None
    return session, orgs.exact(cost)


def book_stream(data, state, sessions, session, cost, now):
    """A session's cumulative cost as the `result` message that ended its
    last turn gave it: the figure its transcript gets only when the process
    ends. It books what the figure adds to the session's baseline as the
    transcript's figure would, split over the turns waiting for it, and
    moves the baseline, so that later figure, or the status line's, books
    only what came after. Only a session whose hooks ran in API mode is
    booked: one they never noted ran on no key of the pool. A figure at or
    below the baseline (a repeat, or one sent late) books and moves nothing.
    Returns what book_hook does."""
    entry = sessions.get(session)
    if not isinstance(entry, dict) or not entry or entry.get("statusline"):
        return []
    last = _amount(entry.get("last_cost_usd"))
    if last is not None and cost <= last:
        return []
    started = orgs.parse_time(entry.get("started_at"))
    start_ms = started.timestamp() * 1000 if started is not None else None
    booked = _book_figure(data, state, entry, (cost, start_ms), now, source="stream")
    entry["updated_at"] = orgs.iso(now)
    return [found + (session,) for found in booked]


def settle_sessions(data, state, sessions, now, skip=None, final=False):
    """Every other session with turns waiting: book a figure its transcript
    gained since the last look; with none ENDED_GRACE after its SessionEnd,
    or when unseen for SESSION_KEEP, book the turns as unknown. `final`, as
    API mode goes off and the records with it, books them as unknown at once:
    a session still running has no later figure for them that is the pool's
    alone. Returns what book_hook does."""
    booked = []
    for session in sorted(sessions):
        entry = sessions[session]
        if session == skip or not isinstance(entry, dict) or not _pending(entry):
            continue
        figure = read_figure(entry, session)
        if figure is not None:
            found = _book_figure(data, state, entry, figure, now)
        else:
            ended = orgs.parse_time(entry.get("ended_at"))
            seen = orgs.parse_time(entry.get("updated_at"))
            stale = final or (ended is not None and now - ended >= ENDED_GRACE) or seen is None \
                or now - seen >= SESSION_KEEP
            found = _book_unknown(data, entry, now) if stale else []
        booked += [one + (session,) for one in found]
    for session in [name for name, entry in sessions.items() if not _pending(entry)]:
        seen = orgs.parse_time(sessions[session].get("updated_at"))
        if seen is None or now - seen >= SESSION_KEEP:
            del sessions[session]
    return booked


def _pending(entry):
    """{organization id: turns} a session ran since its last figure."""
    pending = entry.get("pending") if isinstance(entry, dict) else None
    if not isinstance(pending, dict):
        return {}
    return {org: turns for org, turns in pending.items()
            if isinstance(org, str) and isinstance(turns, int) and not isinstance(turns, bool) and turns > 0}


def read_figure(entry, session):
    """(cumulative cost, start in ms or None) of the last cost-state of
    `session` its transcript gained since entry["scanned"], or None. Only
    whole lines are read, and the offset moves past them; a transcript that
    shrank is read again from its start."""
    path = entry.get("transcript")
    if not isinstance(path, str):
        return None
    try:
        size = os.path.getsize(path)
        offset = entry.get("scanned")
        offset = offset if isinstance(offset, int) and not isinstance(offset, bool) and 0 <= offset <= size else 0
        if size == offset:
            return None
        with open(path, "rb") as handle:
            handle.seek(offset)
            chunk = handle.read(size - offset)
    except OSError:
        return None
    end = chunk.rfind(b"\n")
    if end < 0:
        return None
    entry["scanned"] = offset + end + 1
    found = None
    for line in chunk[:end].split(b"\n"):
        if b'"cost-state"' in line:
            state = orgrun.cost_state(line.decode("utf-8", "replace"))
            if state is not None and state[0] in (None, session):
                found = state[1:]
    return found


def _book_figure(data, state, entry, figure, now, baseline=False, source="transcript"):
    """Book what a figure adds to the session's baseline, split over the
    organizations of the turns waiting for it by their number of turns, or
    to the one it last spent when none is waiting. With no baseline yet, a
    session that began after API mode came on is booked from zero; one that
    began before carried subscription spend, so its figure is only the
    baseline, and so is one that went down. Waiting turns that no delta
    covers are booked as unknown. `source` names the ledger lines, with
    "-split" when the figure is shared."""
    cost, start_ms = figure
    last = _amount(entry.get("last_cost_usd"))
    if last is not None:
        delta = cost - last
    elif baseline:
        delta = None
    else:
        since = orgs.parse_time(state["since"])
        began = datetime.fromtimestamp(start_ms / 1000, timezone.utc) if start_ms is not None else None
        delta = cost if since is not None and began is not None and began >= since else None
    entry["last_cost_usd"] = float(cost)
    if delta is None or delta < 0:
        return _book_unknown(data, entry, now)
    booked = []
    shares = _shares(data, state, entry, delta) if delta > 0 else []
    label = source if len(shares) == 1 else source + "-split"
    for record, usd in shares:
        orgs.book(data, record, usd, now)
        booked.append((record, usd, label))
    entry.pop("pending", None)
    entry.pop("ended_at", None)
    return booked


def _shares(data, state, entry, delta):
    """[(record, USD)] of a delta over the waiting turns' organizations, the
    last share taking what rounding left, so they add up to the delta."""
    pending = {org: turns for org, turns in sorted(_pending(entry).items()) if orgs.by_id(data, org) is not None}
    if not pending:
        target = orgs.by_id(data, entry.get("org")) or orgs.by_id(data, state["active"])
        return [(target, delta)] if target is not None else []
    total, given, shares = sum(pending.values()), orgs.exact(0), []
    for index, (org, turns) in enumerate(pending.items()):
        share = delta - given if index == len(pending) - 1 else \
            (delta * turns / total).quantize(orgs.MICRO, rounding=ROUND_HALF_UP)
        given += share
        shares.append((orgs.by_id(data, org), share))
    return [(record, usd) for record, usd in shares if usd > 0]


def _book_unknown(data, entry, now):
    """One run of unknown cost on each organization with turns waiting, as
    `grazr run` books a run whose cost never came."""
    booked = []
    for org in sorted(_pending(entry)):
        record = orgs.by_id(data, org)
        if record is not None:
            orgs.book(data, record, None, now)
            booked.append((record, None, "unknown"))
    entry.pop("pending", None)
    entry.pop("ended_at", None)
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


def report(data, now, helper_installed, cost_hooks_installed=False):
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
        "cost_hooks_installed": cost_hooks_installed,
        "paused_subscription_rotation": state["enabled"],
    }
