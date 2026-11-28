"""The API credit pool: one API key per Console organization that a
subscription's monthly API credits are delivered to.

Max and Ultra plans come with monthly API credits for one linked Console
organization, spent only by headless runs (`claude -p`, the Agent SDK) on that
organization's API key. No API reports the balance, so what each organization
has left is grazr's own estimate: the grant, less what runs here booked
against it, corrected by hand when the Console says otherwise.

Nothing here touches a key. The keys live in the credential store (stores.py);
this module keeps the index beside them under <state>/orgs/, and never a
secret.
"""

import calendar
import contextlib
import fcntl
import hashlib
import json
import os
import re
import secrets
import subprocess
from datetime import date, datetime, time, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

import atomic
import core

DIR = "orgs"
STATE = "orgs.json"     # {"host_id": ..., "organizations": {id: record}}
LEDGER = "ledger.jsonl"  # one line per run, the newest LEDGER_KEEP kept
LOCK = "orgs.lock"
LEDGER_KEEP = 500

# Not beginning with "-", which a command line would read as a flag (`org remove --all`).
LABEL = re.compile(r"^(?!-)[A-Za-z0-9_-]{1,40}$")
CENT = Decimal("0.01")
MICRO = Decimal("0.000001")
MINIMUM_RESERVE = Decimal("1.00")
RESERVE_SHARE = Decimal("0.05")
# Spend booked past this share of the grant means the estimate is wrong or
# the organization is paying for something: either way, stop using it.
OVERDRAWN_SHARE = Decimal("1.10")
# A refusal soon after a renewal may only mean the grant has not landed yet,
# so it is tried again before the whole cycle is written off.
EARLY_HOURS = 48
EARLY_RETRY_HOURS = 6
# Spend and runs of unknown cost are kept for the current cycle and the one
# before it; older cycles are dropped on every write.

READY, LOW, EMPTY, OVERDRAWN, NO_KEY, DISABLED = "ready", "low", "empty", "overdrawn", "no_key", "disabled"

# Grants by plan, in USD. Max 20x is Ultra's old name.
GRANT_MAX = Decimal("100")
GRANT_ULTRA = Decimal("200")


def money(value):
    """A USD amount rounded to the cent. Floats go through str, so 0.1 stays 0.10."""
    try:
        amount = Decimal(str(value)).quantize(CENT, rounding=ROUND_HALF_UP)
    except (InvalidOperation, ValueError, TypeError):
        raise ValueError("%r is not an amount in USD" % (value,))
    if not amount.is_finite():
        raise ValueError("%r is not an amount in USD" % (value,))
    return amount


def exact(value):
    """A run's cost to the micro-dollar. Many runs cost under a cent, and a
    pool of them rounded one by one would book nothing at all."""
    money(value)
    return Decimal(str(value)).quantize(MICRO, rounding=ROUND_HALF_UP)


def amount(text):
    """An amount a person typed: `12`, `12.5`, `$12.50`. Never negative."""
    cleaned = str(text).strip().lstrip("$").strip()
    if not cleaned:
        raise ValueError("Give an amount in USD")
    parsed = money(cleaned)
    if parsed < 0:
        raise ValueError("An amount cannot be negative, got %s" % cleaned)
    return parsed


def stored(value):
    """An amount as JSON keeps it: a number, to the cent."""
    return float(money(value))


def default_reserve(grant):
    """What is left untouched: 5% of the grant, never under a dollar."""
    return max(MINIMUM_RESERVE, (money(grant) * RESERVE_SHARE).quantize(CENT, rounding=ROUND_HALF_UP))


def default_grant(plan):
    """The monthly grant a plan names, or None when the plan does not say."""
    if not isinstance(plan, dict):
        return None
    if core.is_ultra(plan):
        return GRANT_ULTRA
    text = " ".join(str(plan.get(key) or "").lower() for key in ("type", "tier", "seat_tier"))
    return GRANT_MAX if "max" in text else None


def check_label(label):
    if not isinstance(label, str) or not LABEL.match(label):
        raise ValueError("A label is 1 to 40 letters, digits, - or _, not beginning with -, got %r" % (label,))
    return label


def renews_day(value):
    try:
        day = int(str(value).strip())
    except ValueError:
        raise ValueError("The renewal day is a day of the month, 1 to 31, got %r" % (value,))
    if not 1 <= day <= 31:
        raise ValueError("The renewal day is a day of the month, 1 to 31, got %d" % day)
    return day


def fingerprint(key):
    """Enough to tell two keys apart in a listing, and nothing to use."""
    return hashlib.sha256(key.encode()).hexdigest()[:8]


def new_id():
    """Opaque: it names a keychain item and a file, so it is plain hex."""
    return secrets.token_hex(8)


# The billing cycle. Days are UTC days: the renewal moment is midnight UTC of
# the renewal day, clamped to the month's last day.

def _renewal_in(year, month, day):
    return date(year, month, min(day, calendar.monthrange(year, month)[1]))


def _month_before(year, month):
    return (year - 1, 12) if month == 1 else (year, month - 1)


def _month_after(year, month):
    return (year + 1, 1) if month == 12 else (year, month + 1)


def _utc_day(now):
    return now.astimezone(timezone.utc).date()


def cycle_start(day, now):
    """The date the current cycle began on."""
    today = _utc_day(now)
    this_month = _renewal_in(today.year, today.month, day)
    if today >= this_month:
        return this_month
    return _renewal_in(*_month_before(today.year, today.month), day)


def next_renewal(day, now):
    """The date the next cycle begins on."""
    start = cycle_start(day, now)
    return _renewal_in(*_month_after(start.year, start.month), day)


def _moment(day_date):
    return datetime.combine(day_date, time(0), tzinfo=timezone.utc)


def renewal_moment(record, now):
    """When the record's next cycle begins."""
    return _moment(next_renewal(record["renews_day"], now))


def iso(moment):
    return moment.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def parse_time(value):
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


# One organization's figures.

def new_record(label, grant, day, now, account_id=None, organization_id=None):
    grant = money(grant)
    return {
        "id": new_id(),
        "label": check_label(label),
        "organization_id": organization_id,
        "account_id": account_id,
        "grant_usd": stored(grant),
        "reserve_usd": stored(default_reserve(grant)),
        "renews_day": renews_day(day),
        "adjust_usd": 0.0,
        "reconciled_at": None,
        "spent": {},
        "unknown_runs": {},
        "empty_until": None,
        "empty_reason": None,
        "enabled": True,
        "key": None,
        "auto_reload_attested_at": None,
        "settings_updated_at": iso(now),
        "updated_at": iso(now),
    }


def _cycle_key(record, now):
    return cycle_start(record["renews_day"], now).isoformat()


def _oldest_kept(record, now):
    """The first day of the previous cycle: counters from before it are dropped."""
    start = cycle_start(record["renews_day"], now)
    return cycle_start(record["renews_day"], _moment(start - timedelta(days=1))).isoformat()


def _pruned(cycles, oldest):
    return {cycle: dict(hosts) for cycle, hosts in cycles.items() if cycle >= oldest and isinstance(hosts, dict)}


def spent_cycles(record, now):
    """{cycle start: {host id: USD}} for the current and previous cycle."""
    cycles = record.get("spent")
    return _pruned(cycles, _oldest_kept(record, now)) if isinstance(cycles, dict) else {}


def unknown_cycles(data, record, now):
    """{cycle start: {host id: runs of unknown cost}} for the current and
    previous cycle. A count from before 0.4.7+fork.19 was one number for the
    whole record, and reads as this host's in the current cycle."""
    value = record.get("unknown_runs")
    if isinstance(value, dict):
        return _pruned(value, _oldest_kept(record, now))
    count = value if isinstance(value, int) and not isinstance(value, bool) else 0
    return {_cycle_key(record, now): {data.get("host_id"): count}} if count > 0 and data.get("host_id") else {}


def unknown_by_host(data, record, now):
    """{host id: runs of unknown cost} in the current cycle."""
    return dict(unknown_cycles(data, record, now).get(_cycle_key(record, now), {}))


def unknown_runs(data, record, now):
    return sum(unknown_by_host(data, record, now).values())


def upgrade(data, record, now):
    """Write the old single count of unknown runs in its per-host shape."""
    if not isinstance(record.get("unknown_runs"), dict):
        record["unknown_runs"] = unknown_cycles(data, record, now)


def spent_by_host(record, now):
    """{host id: USD} booked in the current cycle."""
    cycle = (record.get("spent") or {}).get(_cycle_key(record, now))
    return {host: stored(value) for host, value in cycle.items()} if isinstance(cycle, dict) else {}


def spent(record, now):
    return sum((money(value) for value in spent_by_host(record, now).values()), Decimal("0.00"))


def adjustment(record, now):
    """A correction holds for the cycle it was made in: the next grant starts clean."""
    reconciled = parse_time(record.get("reconciled_at"))
    if reconciled is None or reconciled < _moment(cycle_start(record["renews_day"], now)):
        return Decimal("0.00")
    return money(record.get("adjust_usd") or 0)


def remaining(record, now):
    return money(record["grant_usd"]) + adjustment(record, now) - spent(record, now)


def reserve(record):
    value = record.get("reserve_usd")
    return default_reserve(record["grant_usd"]) if value is None else money(value)


def empty_until(record, now):
    """When a refused organization may be tried again, None once it may."""
    until = parse_time(record.get("empty_until"))
    return until if until is not None and until > now else None


def key_here(data, record):
    """Whether this host holds the organization's key. The index names the
    host that stored it, so a record copied from another host has none here."""
    key = record.get("key")
    return isinstance(key, dict) and key.get("host_id") == data.get("host_id")


def state(data, record, now):
    if not record.get("enabled", True):
        return DISABLED
    if not key_here(data, record):
        return NO_KEY
    if spent(record, now) > money(record["grant_usd"]) * OVERDRAWN_SHARE:
        return OVERDRAWN
    if empty_until(record, now):
        return EMPTY
    if remaining(record, now) <= reserve(record):
        return LOW
    return READY


def mark_empty(record, now, reason):
    """A run was refused for want of credits. Early in a cycle the grant may
    not have landed yet, so it is tried again in a few hours; later it waits
    for the renewal."""
    start = _moment(cycle_start(record["renews_day"], now))
    renewal = _moment(next_renewal(record["renews_day"], now))
    if now - start < timedelta(hours=EARLY_HOURS):
        until = min(now + timedelta(hours=EARLY_RETRY_HOURS), renewal)
    else:
        until = renewal
    record["empty_until"] = iso(until)
    record["empty_reason"] = reason
    record["updated_at"] = iso(now)
    return until


def clear_empty(record, now):
    record["empty_until"] = None
    record["empty_reason"] = None
    record["updated_at"] = iso(now)


def set_remaining(record, value, now):
    """The Console's balance, as a correction to the estimate for this cycle."""
    target = amount(value)
    record["adjust_usd"] = stored(target - money(record["grant_usd"]) + spent(record, now))
    record["reconciled_at"] = iso(now)
    record["updated_at"] = iso(now)


def set_grant(record, value, now):
    """A reserve left at its default follows the grant."""
    grant = amount(value)
    if reserve(record) == default_reserve(record["grant_usd"]):
        record["reserve_usd"] = stored(default_reserve(grant))
    record["grant_usd"] = stored(grant)
    record["updated_at"] = iso(now)


def book(data, record, usd, now):
    """Spend a run on this host booked against the current cycle; None for a
    run whose cost is not known. Cycles before the previous one are dropped."""
    host = data["host_id"]
    if usd is None:
        upgrade(data, record, now)
        cycle = record["unknown_runs"].setdefault(_cycle_key(record, now), {})
        cycle[host] = int(cycle.get(host, 0)) + 1
    else:
        cycles = record.setdefault("spent", {})
        cycle = cycles.setdefault(_cycle_key(record, now), {})
        cycle[host] = float((exact(cycle.get(host, 0)) + exact(usd)).quantize(MICRO, rounding=ROUND_HALF_UP))
    prune(record, now)
    record["updated_at"] = iso(now)


def prune(record, now):
    """Drop spend and unknown runs from before the previous cycle."""
    oldest = _oldest_kept(record, now)
    for field in ("spent", "unknown_runs"):
        cycles = record.get(field)
        if isinstance(cycles, dict):
            for old in [cycle for cycle in cycles if not isinstance(cycle, str) or cycle < oldest]:
                del cycles[old]


def tidy(record, now):
    """Drop a lapsed empty mark and counters from before the previous cycle.
    A mark never outlasts its cycle, so a new cycle always starts with none."""
    if record.get("empty_until") and empty_until(record, now) is None:
        record["empty_until"] = None
        record["empty_reason"] = None
    prune(record, now)


def usable(data, now):
    """The organizations a headless run here may spend, best first: the one
    whose credits lapse soonest, then the one with the most left."""
    ready = [record for record in organizations(data) if state(data, record, now) == READY]
    return sorted(ready, key=lambda record: (
        next_renewal(record["renews_day"], now), -remaining(record, now), record["label"],
    ))


def select(data, now):
    found = usable(data, now)
    return found[0] if found else None


# Between hosts. Each host books its own runs under its own host id, so its
# own counts are the true ones; a caller that reaches every host hands each
# the others' with `org merge` (see orgsync.py).

_EARLIEST = datetime.min.replace(tzinfo=timezone.utc)


def newer(theirs, mine):
    """Whether (time, value) from another host beats this host's: the later
    time, and on a tie the larger value, so every host settles on the same."""
    if theirs[0] is None:
        return False
    return (theirs[0], theirs[1]) > (mine[0] or _EARLIEST, mine[1])


def _count(value, whole):
    """A counter as compared, or None for one too mangled to compare."""
    try:
        return int(value) if whole else exact(value)
    except (TypeError, ValueError):
        return None


def projection(data, record, now):
    """This record's figures as one entry of an `org merge` document, for the
    caller to hand every other host. Copied, never computed; no secret."""
    until = empty_until(record, now)
    return {
        "organization_id": record.get("organization_id") or None,
        "fingerprint": fingerprint_of(record),
        "spent": spent_cycles(record, now),
        "unknown_runs_by_host": unknown_cycles(data, record, now),
        "adjust_usd": stored(record.get("adjust_usd") or 0),
        "reconciled_at": record.get("reconciled_at"),
        "empty_until": iso(until) if until else None,
        "empty_reason": record.get("empty_reason") if until else None,
        "grant_usd": stored(record["grant_usd"]),
        "renews_day": record["renews_day"],
        "settings_updated_at": record.get("settings_updated_at"),
    }


def fold(data, record, entry, now, settings=True):
    """Fold another host's figures of the same organization into this record.
    `entry` is a checked merge entry, every field present. Spend and unknown
    runs: every cycle and host, this host's own count kept and another's the
    larger, since a count only grows within its cycle. The correction with
    the latest reconciled_at; the empty mark that lasts longest, never past
    this host's next renewal; with `settings`, the grant and renewal day set
    last. Folding the same entry again changes nothing."""
    if settings and entry["settings_updated_at"] and entry["grant_usd"] is not None and entry["renews_day"]:
        theirs = (money(entry["grant_usd"]), entry["renews_day"])
        if newer((parse_time(entry["settings_updated_at"]), theirs),
                  (parse_time(record.get("settings_updated_at")), (money(record["grant_usd"]), record["renews_day"]))):
            if record.get("reserve_usd") is None or reserve(record) == default_reserve(record["grant_usd"]):
                record["reserve_usd"] = stored(default_reserve(theirs[0]))
            record["grant_usd"], record["renews_day"] = stored(theirs[0]), theirs[1]
            record["settings_updated_at"] = entry["settings_updated_at"]
    if entry["organization_id"] and not record.get("organization_id"):
        record["organization_id"] = entry["organization_id"]
    upgrade(data, record, now)
    oldest = _oldest_kept(record, now)
    counters = (("spent", entry["spent"], False), ("unknown_runs", entry["unknown_runs_by_host"], True))
    for field, incoming, whole in counters:
        if not isinstance(record.get(field), dict):
            record[field] = {}
        cycles = record[field]
        for cycle, hosts in incoming.items():
            if cycle < oldest:
                continue
            for host, value in hosts.items():
                if host == data.get("host_id"):
                    continue
                mine = cycles.get(cycle)
                current = _count(mine.get(host), whole) if isinstance(mine, dict) else None
                if current is None or _count(value, whole) > current:
                    if not isinstance(cycles.get(cycle), dict):
                        cycles[cycle] = {}
                    cycles[cycle][host] = int(value) if whole else float(exact(value))
    if entry["reconciled_at"] and entry["adjust_usd"] is not None:
        if newer((parse_time(entry["reconciled_at"]), money(entry["adjust_usd"])),
                  (parse_time(record.get("reconciled_at")), money(record.get("adjust_usd") or 0))):
            record["adjust_usd"] = stored(entry["adjust_usd"])
            record["reconciled_at"] = entry["reconciled_at"]
    until = parse_time(entry["empty_until"])
    if until is not None:
        until = min(until, _moment(next_renewal(record["renews_day"], now)))
        mine = empty_until(record, now)
        reason = entry["empty_reason"] or ""
        if until > now and newer((until, reason), (mine, (record.get("empty_reason") or "") if mine else "")):
            record["empty_until"] = iso(until)
            record["empty_reason"] = entry["empty_reason"]
    prune(record, now)


# The files.

def directory(state_dir):
    path = os.path.join(state_dir, DIR)
    os.makedirs(path, mode=0o700, exist_ok=True)
    os.chmod(path, 0o700)
    return path


@contextlib.contextmanager
def locked(state_dir):
    """One writer at a time over orgs.json and the ledger."""
    with open(os.path.join(directory(state_dir), LOCK), "a") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX)
        yield


def load(state_dir):
    """The index, or an empty one. Never creates anything, so `status` can
    read it on a host that has no pool."""
    try:
        with open(os.path.join(state_dir, DIR, STATE)) as handle:
            data = json.load(handle)
    except (OSError, ValueError):
        data = None
    if not isinstance(data, dict):
        data = {}
    if not isinstance(data.get("organizations"), dict):
        data["organizations"] = {}
    data.setdefault("host_id", None)
    return data


@contextlib.contextmanager
def changing(state_dir, now):
    """The index to change, saved when the block ends without raising. A
    lapsed empty mark is dropped on the way."""
    with locked(state_dir):
        data = load(state_dir)
        if not data.get("host_id"):
            data["host_id"] = new_id()
        for record in organizations(data):
            upgrade(data, record, now)
        yield data
        for record in organizations(data):
            tidy(record, now)
        save(state_dir, data)


def _well_formed(record):
    """A hand-edited record that would raise deep in the figures is passed
    over, and kept in the file for its owner to mend."""
    if not isinstance(record, dict) or not isinstance(record.get("label"), str):
        return False
    if not isinstance(record.get("id"), str):
        return False
    try:
        money(record.get("grant_usd"))
        renews_day(record.get("renews_day"))
    except ValueError:
        return False
    return True


def save(state_dir, data):
    if not data.get("host_id"):
        data["host_id"] = new_id()
    atomic.write(os.path.join(directory(state_dir), STATE), json.dumps(data, indent=2, sort_keys=True))


def organizations(data):
    """Every usable record, in label order."""
    return sorted(
        (record for record in data["organizations"].values() if _well_formed(record)),
        key=lambda record: record["label"],
    )


def named(data, label):
    return next((record for record in organizations(data) if record["label"] == label), None)


def by_id(data, identifier):
    """The usable record with this id, or None."""
    record = data["organizations"].get(identifier) if isinstance(identifier, str) else None
    return record if _well_formed(record) else None


def with_fingerprint(data, value):
    return next((
        record for record in organizations(data)
        if isinstance(record.get("key"), dict) and record["key"].get("fingerprint") == value
    ), None)


def fingerprint_of(record):
    key = record.get("key")
    value = key.get("fingerprint") if isinstance(key, dict) else None
    return value if isinstance(value, str) and value else None


def match(data, organization_id, fingerprint):
    """This host's record of an organization another host names: by its
    organization id when both sides know one, else by its key's fingerprint,
    unless the two sides name different organization ids. Never by label: a
    label is each host's own name for it."""
    records = organizations(data)
    if organization_id:
        found = next((record for record in records if record.get("organization_id") == organization_id), None)
        if found is not None:
            return found
    if fingerprint:
        for record in records:
            theirs = record.get("organization_id")
            if fingerprint_of(record) == fingerprint and not (organization_id and theirs and theirs != organization_id):
                return record
    return None


def linked_to(data, account_id):
    return next((
        record for record in organizations(data) if account_id and record.get("account_id") == account_id
    ), None)


# The run ledger, written by headless runs.

def append_run(state_dir, entry):
    """One run: {run_id, org, at, cost_usd|null, source, exit, requests}. The
    newest LEDGER_KEEP are kept. Takes the lock itself."""
    with locked(state_dir):
        _append_run(state_dir, entry)


def append_run_held(state_dir, entry):
    """append_run for a caller that holds the lock already, as `changing` does."""
    _append_run(state_dir, entry)


def _append_run(state_dir, entry):
    """append_run for a caller that holds the lock already."""
    runs = _ledger_lines(state_dir)
    runs.append(json.dumps(entry, sort_keys=True))
    atomic.write(os.path.join(directory(state_dir), LEDGER), "".join(
        kept + "\n" for kept in runs[-LEDGER_KEEP:]
    ))


def _ledger_lines(state_dir):
    try:
        with open(os.path.join(state_dir, DIR, LEDGER)) as handle:
            return [line.rstrip("\n") for line in handle if line.strip()]
    except OSError:
        return []


def read_runs(state_dir):
    """Every readable run, oldest first. A torn or hand-edited line is skipped."""
    runs = []
    for line in _ledger_lines(state_dir):
        try:
            entry = json.loads(line)
        except ValueError:
            continue
        if isinstance(entry, dict):
            runs.append(entry)
    return runs


def last_runs(state_dir):
    """{organization id: the time of its newest run}."""
    newest = {}
    for entry in read_runs(state_dir):
        if isinstance(entry.get("org"), str) and isinstance(entry.get("at"), str):
            newest[entry["org"]] = entry["at"]
    return newest


# A run in progress leaves <state>/orgs/runs/<run_id>.json, {run_id, org,
# started_at, pid}, from before its command starts until it is booked. One its
# process did not live to book is booked as a run of unknown cost.

RUNS = "runs"
# `ps` gives elapsed time to the second, so a start this close to the file's
# is the same process.
PID_START_SLACK_SECONDS = 2
PS_BINS = ("/bin/ps", "/usr/bin/ps")


def _run_path(state_dir, run_id):
    return os.path.join(state_dir, DIR, RUNS, run_id + ".json")


def start_run(state_dir, run_id, org_id, now, pid):
    path = os.path.join(directory(state_dir), RUNS)
    os.makedirs(path, mode=0o700, exist_ok=True)
    atomic.write(_run_path(state_dir, run_id), json.dumps(
        {"run_id": run_id, "org": org_id, "started_at": iso(now), "pid": pid}, sort_keys=True))


def end_run(state_dir, run_id):
    try:
        os.unlink(_run_path(state_dir, run_id))
    except FileNotFoundError:
        pass


def finish_run(state_dir, entry, cost, now, organization_id=None, empty_reason=None):
    """Book a finished run under one lock: its cost (None when unknown)
    against its organization, its ledger line, the organization id the API
    named when the record has none, and an empty mark for a run refused for
    want of credits. Then its run file goes. Returns the record as booked, or
    None when the organization was removed meanwhile."""
    with changing(state_dir, now) as data:
        record = data["organizations"].get(entry["org"])
        if not _well_formed(record):
            record = None
        if record is not None:
            book(data, record, cost, now)
            if organization_id and not record.get("organization_id"):
                record["organization_id"] = organization_id
            if empty_reason:
                mark_empty(record, now, empty_reason)
        _append_run(state_dir, entry)
    end_run(state_dir, entry["run_id"])
    return record


def _process_started(pid, now):
    """When a live process started, from `ps`'s elapsed time, or None."""
    for ps in PS_BINS:
        if not os.path.exists(ps):
            continue
        try:
            completed = subprocess.run([ps, "-o", "etime=", "-p", str(pid)], capture_output=True, text=True,
                                       timeout=5)
        except (OSError, subprocess.TimeoutExpired):
            return None
        match = re.match(r"^\s*(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s*$", completed.stdout or "")
        if completed.returncode != 0 or not match:
            return None
        days, hours, minutes, seconds = (int(part or 0) for part in match.groups())
        return now - timedelta(days=days, hours=hours, minutes=minutes, seconds=seconds)
    return None


def run_alive(pid, started_at, now):
    """Whether the process that wrote a run file still runs: its pid is alive
    and did not start after the file was written, which a reused pid would."""
    if not isinstance(pid, int) or isinstance(pid, bool) or pid <= 0:
        return False
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        pass
    except (OverflowError, OSError):
        return False
    began = _process_started(pid, now)
    if began is None or started_at is None:
        return True
    return began <= started_at + timedelta(seconds=PID_START_SLACK_SECONDS)


def settle_leftover_runs(state_dir, now, alive=run_alive):
    """Book every run file whose process is gone as a run of unknown cost, and
    delete it. The one place leftovers are settled; without a runs directory
    it touches nothing. Returns how many it booked."""
    folder = os.path.join(state_dir, DIR, RUNS)
    try:
        names = sorted(name for name in os.listdir(folder) if name.endswith(".json"))
    except OSError:
        return 0
    leftovers = []
    for name in names:
        path = os.path.join(folder, name)
        try:
            with open(path) as handle:
                entry = json.load(handle)
        except FileNotFoundError:
            continue
        except (OSError, ValueError):
            entry = None
        if not isinstance(entry, dict):
            leftovers.append((path, {}))
            continue
        if not alive(entry.get("pid"), parse_time(entry.get("started_at")), now):
            leftovers.append((path, entry))
    if not leftovers:
        return 0
    with changing(state_dir, now) as data:
        for path, entry in leftovers:
            org_id = entry.get("org")
            record = data["organizations"].get(org_id) if isinstance(org_id, str) else None
            if _well_formed(record):
                book(data, record, None, now)
            if isinstance(org_id, str):
                _append_run(state_dir, {
                    "run_id": entry.get("run_id") or _run_id_of(path), "org": org_id, "at": iso(now),
                    "cost_usd": None, "source": "leftover", "exit": None, "requests": None,
                })
            try:
                os.unlink(path)
            except FileNotFoundError:
                pass
    return len(leftovers)


def _run_id_of(path):
    return os.path.splitext(os.path.basename(path))[0]


# What `status --json` reports.

def report(data, now, account_names, last_run_at=None, cli_installed=False):
    """The pool, or None without an organization. Reads the index only: no
    key is ever fetched to say whether it is there."""
    records = organizations(data)
    if not records:
        return None
    last_run_at = last_run_at or {}
    rows = []
    totals = {"grant": Decimal("0.00"), "remaining": Decimal("0.00"), "usable": Decimal("0.00")}
    for record in records:
        current = state(data, record, now)
        left = remaining(record, now)
        held = reserve(record)
        if current != DISABLED:
            totals["grant"] += money(record["grant_usd"])
            totals["remaining"] += max(left, Decimal("0.00"))
        if current == READY:
            totals["usable"] += max(left - held, Decimal("0.00"))
        key = record.get("key") if isinstance(record.get("key"), dict) else {}
        until = empty_until(record, now)
        rows.append({
            "id": record["id"],
            "label": record["label"],
            "organization_id": record.get("organization_id"),
            "fingerprint": fingerprint_of(record),
            "account_id": record.get("account_id"),
            "account_name": account_names.get(record.get("account_id")),
            "grant_usd": stored(record["grant_usd"]),
            "reserve_usd": stored(held),
            "renews_day": record["renews_day"],
            "cycle_start": cycle_start(record["renews_day"], now).isoformat(),
            "renews_at": next_renewal(record["renews_day"], now).isoformat(),
            "spent_usd": stored(spent(record, now)),
            "spent_by_host": spent_by_host(record, now),
            "unknown_runs": unknown_runs(data, record, now),
            "unknown_runs_by_host": unknown_by_host(data, record, now),
            "remaining_usd": stored(left),
            "state": current,
            "empty_until": iso(until) if until else None,
            "empty_reason": record.get("empty_reason") if until else None,
            "key": {
                "present": key_here(data, record),
                "store": key.get("store"),
                "fingerprint": key.get("fingerprint"),
                "stored_at": key.get("stored_at"),
            },
            "last_run_at": last_run_at.get(record["id"]),
            "reconciled_at": record.get("reconciled_at"),
            "updated_at": record.get("updated_at"),
            "settings_updated_at": record.get("settings_updated_at"),
            "auto_reload_attested_at": record.get("auto_reload_attested_at"),
            "merge": projection(data, record, now),
        })
    return {
        "host_id": data.get("host_id"),
        "cli_installed": cli_installed,
        "total_grant_usd": stored(totals["grant"]),
        "total_remaining_usd": stored(totals["remaining"]),
        "usable_here_usd": stored(totals["usable"]),
        "organizations": rows,
    }
