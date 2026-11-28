"""Moving the API credit pool between hosts.

A caller that reaches several hosts, such as Orca's main process over ssh,
moves organizations by piping `org export` on one host into `org import
--stdin` on another. The keys travel on that pipe and nowhere else: never on
argv, in the environment, a log, a notice or `status --json`.

Spend carries no secret. The caller reads every host's `status --json`, puts
each organization's `merge` entry from every host into one document, and
hands that to every host's `org merge --stdin`. Each host books its own runs
under its own host id, so each keeps its own counts and takes the larger of
everyone else's (orgs.fold). A host's ledger and run files never leave it.

An organization is the same one on two hosts by its organization id when
both know it, else by its key's fingerprint; never by label, which is each
host's own name for it. An import keeps the exporting host's record id when
it is free here, so a moved organization has the same id on both.

API mode (`api_mode` in orgs.json, see apimode.py) is each host's own: no
document carries it, and an `api_mode` in one is ignored.
"""

import itertools
import json
import re
from datetime import date

import orgs

EXPORT_TAG = "grazr_org_export"
MERGE_TAG = "grazr_org_merge"
VERSION = 1
KEY_SHAPE = "sk-ant-"

CYCLE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
HOST = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
RECORD_ID = re.compile(r"^[0-9a-f]{16}$")
FINGERPRINT = re.compile(r"^[0-9a-f]{8}$")
IDENTIFIER = re.compile(r"^[A-Za-z0-9_.:-]{1,128}$")
REASON_LENGTH = 200

KEY_IN_MERGE = ("The merge document holds something shaped like an API key (sk-ant-...). A merge carries "
                "spend only, never a key, so nothing was merged")
KEY_OUT_OF_PLACE = ("The organizations to import hold something shaped like an API key outside a key field, "
                    "so nothing was imported")


# Checking a document. A refusal names the field, never its value.

def _strings(value):
    """Every string in a parsed JSON value, keys included."""
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for name, item in value.items():
            yield name
            yield from _strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from _strings(item)


def _holds_key(value):
    return any(KEY_SHAPE in text for text in _strings(value))


def _refuse(where, field, wanted):
    raise ValueError("%s: %s %s" % (where, field, wanted))


def _text(item, field, where, pattern=None, length=None):
    value = item.get(field)
    if value is None or value == "":
        return None
    if not isinstance(value, str) or (pattern and not pattern.match(value)) or (length and len(value) > length):
        _refuse(where, field, "is not a valid value")
    return value


def _time(item, field, where):
    value = item.get(field)
    if value is None:
        return None
    if orgs.parse_time(value) is None:
        _refuse(where, field, "is not an ISO 8601 time")
    return value


def _number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _amount(item, field, where, required=False, negative=False):
    value = item.get(field)
    if value is None and not required:
        return None
    if not _number(value):
        _refuse(where, field, "is not an amount in USD")
    try:
        parsed = orgs.money(value)
    except ValueError:
        _refuse(where, field, "is not an amount in USD")
    if parsed < 0 and not negative:
        _refuse(where, field, "cannot be negative")
    return float(value)


def _day(item, field, where, required=False):
    value = item.get(field)
    if value is None and not required:
        return None
    if not isinstance(value, int) or isinstance(value, bool) or not 1 <= value <= 31:
        _refuse(where, field, "is not a day of the month, 1 to 31")
    return value


def _counters(item, field, where, whole):
    """{cycle start: {host id: count}}: USD for spend, whole runs otherwise."""
    value = item.get(field)
    if value is None:
        return {}
    wanted = "is not {cycle start: {host id: %s}}" % ("runs" if whole else "USD")
    if not isinstance(value, dict):
        _refuse(where, field, wanted)
    checked = {}
    for cycle, hosts in value.items():
        try:
            valid = bool(CYCLE.match(cycle)) and date.fromisoformat(cycle) is not None
        except ValueError:
            valid = False
        if not valid or not isinstance(hosts, dict):
            _refuse(where, field, wanted)
        checked[cycle] = {}
        for host, count in hosts.items():
            good = HOST.match(host) and _number(count) and count >= 0
            if good and whole:
                good = isinstance(count, int)
            if good and not whole:
                try:
                    orgs.exact(count)
                except ValueError:
                    good = False
            if not good:
                _refuse(where, field, wanted)
            checked[cycle][host] = count
    return checked


def _organizations(document, tag, what):
    if not isinstance(document, dict) or type(document.get(tag)) is not int or document[tag] != VERSION:
        raise ValueError("That is not %s of version %d (%s: %d)" % (what, VERSION, tag, VERSION))
    found = document.get("organizations")
    if not isinstance(found, list):
        raise ValueError("The document has no list of organizations")
    for number, item in enumerate(found, start=1):
        if not isinstance(item, dict):
            raise ValueError("organization %d is not an object" % number)
    return found


def _merge_fields(item, where, unknown_runs="unknown_runs_by_host"):
    return {
        "organization_id": _text(item, "organization_id", where, IDENTIFIER),
        "fingerprint": _text(item, "fingerprint", where, FINGERPRINT),
        "spent": _counters(item, "spent", where, whole=False),
        "unknown_runs_by_host": _counters(item, unknown_runs, where, whole=True),
        "adjust_usd": _amount(item, "adjust_usd", where, negative=True),
        "reconciled_at": _time(item, "reconciled_at", where),
        "empty_until": _time(item, "empty_until", where),
        "empty_reason": _text(item, "empty_reason", where, length=REASON_LENGTH),
        "grant_usd": _amount(item, "grant_usd", where),
        "renews_day": _day(item, "renews_day", where),
        "settings_updated_at": _time(item, "settings_updated_at", where),
    }


def check_merge(text):
    """The entries of an `org merge` document, every field checked and
    present. Refused whole if anything in it is shaped like a key."""
    if KEY_SHAPE in text:
        raise ValueError(KEY_IN_MERGE)
    try:
        document = json.loads(text)
    except ValueError:
        raise ValueError("The merge document is not JSON")
    if _holds_key(document):
        raise ValueError(KEY_IN_MERGE)
    found = _organizations(document, MERGE_TAG, "an org merge document")
    return [_merge_fields(item, "organization %d" % number) for number, item in enumerate(found, start=1)]


def _account_link(item, where):
    link = item.get("account")
    if link is None:
        return None
    if not isinstance(link, dict) or not isinstance(link.get("login"), str) or not IDENTIFIER.match(link["login"]):
        _refuse(where, "account", "is not {login, organization_uuid}")
    return {"login": link["login"].lower(),
            "organization_uuid": (_text(link, "organization_uuid", where, IDENTIFIER) or "").lower() or None}


def check_export(text, check_key):
    """The entries of an `org export` document, every field checked as `org
    add` checks it; fields it does not know are ignored. `check_key` is the
    API key check of `org add`. A refusal never repeats a key."""
    try:
        document = json.loads(text)
    except ValueError:
        raise ValueError("The organizations to import are not JSON")
    found = _organizations(document, EXPORT_TAG, "an org export document")
    entries = []
    for number, item in enumerate(found, start=1):
        where = "organization %d" % number
        if _holds_key({name: value for name, value in item.items() if name != "key"}):
            raise ValueError(KEY_OUT_OF_PLACE)
        try:
            key = check_key(item.get("key") if isinstance(item.get("key"), str) else None)
        except ValueError as error:
            raise ValueError("%s: %s" % (where, error))
        if item.get("fingerprint") is not None and item.get("fingerprint") != orgs.fingerprint(key):
            _refuse(where, "fingerprint", "does not match its key")
        try:
            label = orgs.check_label(importable_label(item.get("label")))
        except ValueError as error:
            raise ValueError("%s: %s" % (where, error))
        where = "%s (%s)" % (where, label)
        enabled = item.get("enabled", True)
        if not isinstance(enabled, bool):
            _refuse(where, "enabled", "is not true or false")
        entry = _merge_fields(item, where, unknown_runs="unknown_runs")
        entry.update({
            "id": _text(item, "id", where, RECORD_ID),
            "label": label,
            "label_given": item.get("label"),
            "key": key,
            "fingerprint": orgs.fingerprint(key),
            "account": _account_link(item, where),
            "grant_usd": _amount(item, "grant_usd", where, required=True),
            "reserve_usd": _amount(item, "reserve_usd", where),
            "renews_day": _day(item, "renews_day", where, required=True),
            "auto_reload_attested_at": _time(item, "auto_reload_attested_at", where),
            "enabled": enabled,
        })
        entries.append(entry)
    return entries


# Writing a document.

def export_entry(data, record, key, account, now):
    """One organization as `org import` recreates it. `account` names the
    linked account by its login and organization uuids, never its e-mail."""
    until = orgs.empty_until(record, now)
    return {
        "id": record["id"],
        "label": record["label"],
        "organization_id": record.get("organization_id") or None,
        "account": account,
        "grant_usd": orgs.stored(record["grant_usd"]),
        "reserve_usd": None if record.get("reserve_usd") is None else orgs.stored(record["reserve_usd"]),
        "renews_day": record["renews_day"],
        "adjust_usd": orgs.stored(record.get("adjust_usd") or 0),
        "reconciled_at": record.get("reconciled_at"),
        "auto_reload_attested_at": record.get("auto_reload_attested_at"),
        "enabled": bool(record.get("enabled", True)),
        "spent": orgs.spent_cycles(record, now),
        "unknown_runs": orgs.unknown_cycles(data, record, now),
        "empty_until": orgs.iso(until) if until else None,
        "empty_reason": record.get("empty_reason") if until else None,
        "settings_updated_at": record.get("settings_updated_at"),
        "updated_at": record.get("updated_at"),
        "fingerprint": orgs.fingerprint(key),
        "key": key,
    }


def export_document(entries, host_id, now):
    return {EXPORT_TAG: VERSION, "exported_at": orgs.iso(now), "from_host": host_id, "organizations": entries}


# Applying one.

def importable_label(label):
    """A label as given, or without the leading "-" a label may not have
    (from an older engine's export); "org" when nothing else is left."""
    if isinstance(label, str) and label.startswith("-"):
        return label.lstrip("-") or "org"
    return label


def free_label(data, label):
    """The label, or the first `label-N` no organization here has."""
    if orgs.named(data, label) is None:
        return label
    for number in itertools.count(2):
        suffix = "-%d" % number
        candidate = label[:40 - len(suffix)] + suffix
        if orgs.named(data, candidate) is None:
            return candidate


def _snapshot(record):
    return json.dumps(record, sort_keys=True)


def _link(data, record, entry, account_of, notes, created):
    """Link the account the entry names, when it is enrolled here and linked
    to no other organization. Otherwise the link is left as it was."""
    if entry["account"] is None:
        record["account_id"] = None
        return
    account = account_of(entry["account"])
    if account is None:
        notes.append("its account is not enrolled here, so it was %s" % (
            "imported without the link" if created else "left linked as it was"))
        return
    other = orgs.linked_to(data, account.id)
    if other is not None and other is not record:
        notes.append("%s is linked to %s here, so it was %s" % (
            account.name, other["label"], "imported without the link" if created else "left linked as it was"))
        return
    record["account_id"] = account.id


def import_organizations(data, entries, now, put_key, account_of):
    """Create or update a record for each checked entry. `put_key(record,
    key)` stores a key and returns the record's new `key` index entry;
    `account_of(link)` is the enrolled account a link names, or None.
    Returns one reply per entry: {label, id, result, key_replaced,
    renamed_from, notes}, never the key."""
    replies = []
    for entry in entries:
        notes = []
        record = orgs.match(data, entry["organization_id"], entry["fingerprint"])
        if record is None:
            twin = orgs.with_fingerprint(data, entry["fingerprint"])
            if twin is not None:
                replies.append({"label": twin["label"], "id": twin["id"], "result": "skipped", "key_replaced": False,
                                "renamed_from": None, "notes": [
                                    "its key is here already as %s, recorded for another organization id"
                                    % twin["label"]]})
                continue
            replies.append(_create(data, entry, now, put_key, account_of, notes))
            continue
        before = _snapshot(record)
        replaced = False
        if not orgs.key_here(data, record) or orgs.fingerprint_of(record) != entry["fingerprint"]:
            replaced = orgs.key_here(data, record)
            record["key"] = put_key(record, entry["key"])
            notes.append("its key was replaced" if replaced else "its key is stored here now")
        if orgs.newer((orgs.parse_time(entry["settings_updated_at"]), 0),
                       (orgs.parse_time(record.get("settings_updated_at")), 0)):
            default = orgs.default_reserve(record["grant_usd"])
            if record.get("reserve_usd") is not None and orgs.reserve(record) == default:
                record["reserve_usd"] = orgs.stored(orgs.default_reserve(entry["grant_usd"]))
            record["grant_usd"], record["renews_day"] = orgs.stored(entry["grant_usd"]), entry["renews_day"]
            if entry["reserve_usd"] is not None:
                record["reserve_usd"] = orgs.stored(entry["reserve_usd"])
            record["enabled"] = entry["enabled"]
            record["auto_reload_attested_at"] = entry["auto_reload_attested_at"]
            record["settings_updated_at"] = entry["settings_updated_at"]
            _link(data, record, entry, account_of, notes, created=False)
        orgs.fold(data, record, entry, now, settings=False)
        changed = _snapshot(record) != before
        if changed:
            record["updated_at"] = orgs.iso(now)
        replies.append({"label": record["label"], "id": record["id"], "result": "updated" if changed else "unchanged",
                        "key_replaced": replaced, "renamed_from": None, "notes": notes})
    return replies


def _create(data, entry, now, put_key, account_of, notes):
    given = entry.get("label_given") or entry["label"]
    label = free_label(data, entry["label"])
    if entry["label"] != given:
        notes.append("imported as %s, since a label may not begin with -" % label)
    elif label != entry["label"]:
        notes.append("imported as %s, since %s here is another organization" % (label, entry["label"]))
    record = orgs.new_record(label, entry["grant_usd"], entry["renews_day"], now,
                             organization_id=entry["organization_id"])
    if entry["id"] and entry["id"] not in data["organizations"]:
        record["id"] = entry["id"]
    if entry["reserve_usd"] is not None:
        record["reserve_usd"] = orgs.stored(entry["reserve_usd"])
    record.update({
        "enabled": entry["enabled"],
        "auto_reload_attested_at": entry["auto_reload_attested_at"],
        "settings_updated_at": entry["settings_updated_at"],
        # Nothing of this host's own is here yet, so every host's count is taken as it came.
        "spent": {cycle: dict(hosts) for cycle, hosts in entry["spent"].items()},
        "unknown_runs": {cycle: dict(hosts) for cycle, hosts in entry["unknown_runs_by_host"].items()},
    })
    _link(data, record, entry, account_of, notes, created=True)
    orgs.fold(data, record, entry, now, settings=False)
    record["key"] = put_key(record, entry["key"])
    data["organizations"][record["id"]] = record
    return {"label": label, "id": record["id"], "result": "created", "key_replaced": False,
            "renamed_from": given if label != given else None, "notes": notes}


def merge_organizations(data, entries, now):
    """Fold each entry into this host's record of its organization. An entry
    for an organization this host does not have is passed over: a merge never
    creates a record or implies a key. Returns (labels changed, the
    {organization_id, fingerprint} of every entry passed over)."""
    changed, unmatched = [], []
    for entry in entries:
        record = orgs.match(data, entry["organization_id"], entry["fingerprint"])
        if record is None:
            named = {"organization_id": entry["organization_id"], "fingerprint": entry["fingerprint"]}
            if named not in unmatched:
                unmatched.append(named)
            continue
        before = _snapshot(record)
        orgs.fold(data, record, entry, now)
        if _snapshot(record) != before:
            record["updated_at"] = orgs.iso(now)
            if record["label"] not in changed:
                changed.append(record["label"])
    return changed, unmatched
