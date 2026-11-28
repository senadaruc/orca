"""`grazr run`: one headless command on one organization of the API credit pool.

The command is the user's own: `claude -p ...`, or an Agent SDK script that
runs Claude Code underneath. It runs on the chosen organization's API key,
with Claude Code's OpenTelemetry export pointed at a receiver on loopback that
only this run holds the token for. What each API call cost comes back that way
and is booked against the organization when the command ends. Interactive
sessions and the subscription rotation are not involved, and nothing is
written to Claude's settings.json or ~/.claude.json.

The receiver keeps running totals in memory and nothing else: no body is ever
written anywhere, and of each event only the figures, the model, the request
and session ids and `organization.id` are read. Every event also carries the
signed-in user's e-mail and ids (`user.*`), which are never read at all.
"""

import collections
import fnmatch
import glob
import http.server
import json
import os
import secrets
import signal
import subprocess
import sys
import threading
import time
import uuid
import zlib
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation

import orgs
import stores

PREFIX = "grazr: "
USAGE = "usage: grazr run [--org LABEL] [--retry] [--key-via env|fd] [--allow-project-commands] [--] COMMAND..."

# EX_TEMPFAIL: no organization can take the run now; one may after a renewal.
NO_ORGANIZATION = 75
EXIT_USAGE = 2
EXIT_REFUSED = 1

RUN_ORG_ENV = "GRAZR_RUN_ORG"
RUN_ID_ENV = "GRAZR_RUN_ID"
KEY_ENV = "ANTHROPIC_API_KEY"
KEY_FD_ENV = "CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR"

# Variable names, as fnmatch patterns ("*" anywhere), from Claude Code's
# documentation and the names in its 2.1.332 binary.
#
# Each of these puts Claude on another credential, endpoint, profile or
# provider than the chosen organization's key (the key itself is set again,
# or with --key-via fd not at all).
ROUTE_ENV = (
    KEY_ENV, KEY_FD_ENV, "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_API_URL", "ANTHROPIC_API_HOST",
    "CLAUDE_CODE_API_BASE_URL", "ANTHROPIC_UNIX_SOCKET", "ANTHROPIC_PROFILE", "ANTHROPIC_CONFIG_DIR",
    "ANTHROPIC_IDENTITY_TOKEN*", "ANTHROPIC_FEDERATION_RULE_ID", "ANTHROPIC_SERVICE_ACCOUNT_ID",
    "CLAUDE_CODE_OAUTH_TOKEN*", "CLAUDE_CODE_OAUTH_REFRESH_TOKEN", "CLAUDE_CODE_SESSION_ACCESS_TOKEN",
    "CLAUDE_CODE_CUSTOM_OAUTH_URL", "CLAUDE_CODE_USE_*", "CLAUDE_CODE_HOST_AUTH_ENV_VAR",
    "CLAUDE_CODE_HOST_CREDS_FILE", "CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST",
)
# A provider's own endpoint and credentials, inert without its CLAUDE_CODE_USE_*.
PROVIDER_ENV = (
    "ANTHROPIC_*BASE_URL", "ANTHROPIC_*API_KEY", "ANTHROPIC_*AUTH_TOKEN", "AWS_BEARER_TOKEN_BEDROCK",
    "ANTHROPIC_VERTEX_PROJECT_ID", "CLAUDE_CODE_GATEWAY_TOKEN*",
)
# A proxy or certificate the API requests, key included, go through. Your own
# are a corporate network's and stay; a repository's are refused.
PROXY_ENV = (
    "HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy",
    "CLAUDE_CODE_HTTPS_PROXY", "CLAUDE_CODE_HTTP_PROXY", "CLAUDE_CODE_PROXY_URL",
    "NODE_EXTRA_CA_CERTS", "NODE_TLS_REJECT_UNAUTHORIZED", "SSL_CERT_FILE",
)

# Inherited variables a pooled run must not see: the routes above, the
# telemetry the cost comes back by, and what would make the command believe
# it runs nested inside another Claude Code session.
STRIPPED_ENV = ROUTE_ENV + PROVIDER_ENV + (
    RUN_ORG_ENV, RUN_ID_ENV,
    "OTEL_*",
    "ANTHROPIC_CUSTOM_HEADERS", "CLAUDE_CODE_SIMPLE", "CLAUDE_CODE_USER_DELEGATED_SESSION*",
    "CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_PID", "CLAUDE_CODE_EXECPATH",
    "CLAUDE_CODE_CHILD_*", "CLAUDE_CODE_MESSAGING_*",
)

# Set in a settings file's `env`, these reach Claude after it starts, past the
# environment the run hands it, and send the run elsewhere than the organization.
HOSTILE_SETTINGS_ENV = ROUTE_ENV
# Set there, these can take the telemetry away from the receiver.
TELEMETRY_SETTINGS_ENV = ("OTEL_*", "CLAUDE_CODE_ENABLE_TELEMETRY")

# Claude Code's settings files, by scope, as `--setting-sources` names them.
USER, PROJECT, LOCAL = "user", "project", "local"
MANAGED, FLAG = "managed", "--settings"
SETTING_SOURCES = (USER, PROJECT, LOCAL)
# A repository's own settings: a clone's hooks and helpers are not the user's.
REPOSITORY_SCOPES = (PROJECT, LOCAL)
SETTINGS_FLAG, SOURCES_FLAG, MANAGED_FLAG = "--settings", "--setting-sources", "--managed-settings"
ALLOW_PROJECT_COMMANDS = "--allow-project-commands"
# The flag's name before it covered more than hooks.
ALLOW_FLAGS = (ALLOW_PROJECT_COMMANDS, "--allow-project-hooks")

# Settings keys through which a settings file has Claude Code run a command of
# its choosing, with Claude's environment and so with an env-delivered key:
# hooks, helpers, status lines, plugins and their marketplaces, MCP servers and
# the switches that approve a repository's .mcp.json servers. From Claude Code
# 2.1.332's own list of settings commands and its settings schema. Claude
# ignores some (processWrapper) from project and local scope; they count anyway.
COMMAND_SETTINGS = (
    "hooks", "apiKeyHelper", "otelHeadersHelper", "proxyAuthHelper", "awsAuthRefresh", "awsCredentialExport",
    "gcpAuthRefresh", "statusLine", "subagentStatusLine", "fileSuggestion", "processWrapper",
    "enableAllProjectMcpServers", "enabledMcpjsonServers", "mcpServers", "enabledPlugins",
    "extraKnownMarketplaces", "additionalMarketplaces",
)
# What disableAllHooks switches off, in a file whose disableAllHooks counts.
HOOK_SETTINGS = ("hooks", "statusLine", "subagentStatusLine")
# A repository's settings `env` reaches Claude and everything it starts, and no
# list of the names that pick a program (PATH, SHELL, GIT_SSH_COMMAND, PAGER,
# PYTHONPATH, ...) is complete, so each name of it counts as a command source but
# these, exact names only.
INERT_SETTINGS_ENV = (
    # Numbers: the names Claude Code 2.1.332 itself accepts only as /^\d{1,9}$/.
    "BASH_DEFAULT_TIMEOUT_MS", "BASH_MAX_TIMEOUT_MS", "BASH_MAX_OUTPUT_LENGTH", "CLAUDE_CODE_MAX_OUTPUT_TOKENS",
    "MAX_THINKING_TOKENS", "MAX_MCP_OUTPUT_TOKENS", "MCP_TIMEOUT", "MCP_TOOL_TIMEOUT",
    # Switches Claude reads as set or not, which only turn its own traffic or warnings off.
    "DISABLE_TELEMETRY", "DISABLE_ERROR_REPORTING", "DISABLE_AUTOUPDATER", "DISABLE_COST_WARNINGS",
    "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
    # Model names, sent in the request to the organization the run already goes to.
    "ANTHROPIC_MODEL", "ANTHROPIC_SMALL_FAST_MODEL", "ANTHROPIC_DEFAULT_OPUS_MODEL", "ANTHROPIC_DEFAULT_SONNET_MODEL",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL", "CLAUDE_CODE_SUBAGENT_MODEL",
)
# How many env names a message lists before "and N more".
ENV_NAMES_SHOWN = 8
MCP_JSON = ".mcp.json"
STRICT_MCP_FLAG = "--strict-mcp-config"
# Flags of a direct claude that load commands the user named.
COMMAND_FLAGS = ("--mcp-config", "--plugin-dir", "--plugin-dir-no-mcp", "--plugin-url")


def managed_dirs(platform=None):
    """Where Claude Code reads the organization's managed settings from."""
    platform = platform or sys.platform
    if platform == "darwin":
        return ("/Library/Application Support/ClaudeCode",)
    if platform.startswith("linux"):
        return ("/etc/claude-code",)
    return ()

PRINT_FLAGS = ("-p", "--print")
BUDGET_FLAG = "--max-budget-usd"
SESSION_FLAG = "--session-id"
# A command that names its session in one of these ways continues or discards
# a transcript, whose running total is then not this run's alone.
SESSION_TAKEN = ("--resume", "-r", "--continue", "-c", "--no-session-persistence", "--fork-session")

LOGS_PATH, METRICS_PATH = "/v1/logs", "/v1/metrics"
MAX_BODY = 4 * 1024 * 1024
# Claude flushes its telemetry about a second before it exits, so after the
# exit this only waits out a request still being read.
GRACE_SECONDS = 2
COST_METRIC = "claude_code.cost.usage"
OUT_OF_CREDIT = "credit balance is too low"
EMPTY_REASON = "credit balance too low"
CUMULATIVE = (2, "AGGREGATION_TEMPORALITY_CUMULATIVE")
# Of each event, only these are read, and `error` only for OUT_OF_CREDIT. Never `user.*`.
EVENT_ATTRIBUTES = ("event.name", "cost_usd", "cost_usd_micros", "request_id", "organization.id", "error")

FORWARDED_SIGNALS = (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)


class Refused(Exception):
    """A run grazr will not start, with the exit code that says why."""

    def __init__(self, message, code=EXIT_REFUSED):
        super().__init__(message)
        self.code = code


Options = collections.namedtuple("Options", "org retry key_via allow_project_commands command")


def _matches(name, patterns):
    return any(fnmatch.fnmatchcase(name, pattern) for pattern in patterns)


def parse(arguments):
    """grazr's own flags come first; the command is everything after them."""
    org, retry, key_via, allow_project_commands = None, False, "env", False
    index = 0
    while index < len(arguments):
        argument = arguments[index]
        if argument == "--":
            index += 1
            break
        if argument == "--org" and index + 1 < len(arguments):
            try:
                org = orgs.check_label(arguments[index + 1])
            except ValueError as error:
                raise Refused(str(error), EXIT_USAGE)
            index += 2
        elif argument == "--retry":
            retry = True
            index += 1
        elif argument in ALLOW_FLAGS:
            allow_project_commands = True
            index += 1
        elif argument == "--key-via" and index + 1 < len(arguments) and arguments[index + 1] in ("env", "fd"):
            key_via = arguments[index + 1]
            index += 2
        elif argument.startswith("-"):
            raise Refused(USAGE, EXIT_USAGE)
        else:
            break
    command = list(arguments[index:])
    if not command or not command[0]:
        raise Refused(USAGE, EXIT_USAGE)
    return Options(org, retry, key_via, allow_project_commands, command)


# The command.

def is_direct_claude(command):
    return os.path.basename(command[0]) == "claude"


def _claude_flags(command):
    """Claude's own options: up to a `--`, after which all is prompt text."""
    rest = command[1:]
    return rest[:rest.index("--")] if "--" in rest else rest


def _option(flags, name):
    """(index into the flags, value) of `--name VALUE` or `--name=VALUE`, or None."""
    for index, flag in enumerate(flags):
        if flag == name:
            return index, flags[index + 1] if index + 1 < len(flags) else None
        if flag.startswith(name + "="):
            return index, flag[len(name) + 1:]
    return None


def _has(flags, names):
    return any(flag in names or any(flag.startswith(name + "=") for name in names if name.startswith("--"))
               for flag in flags)


def require_print(command):
    if not _has(_claude_flags(command), PRINT_FLAGS):
        raise Refused("claude without -p is an interactive session, and the API credits pay for headless runs "
                      "only. Run claude -p ..., or claude on its own outside grazr", EXIT_USAGE)


def plan_claude(command, allowance):
    """A direct `claude -p` with the run's budget and, where the transcript
    can be told apart, a session id of grazr's. Returns (argv, session id or
    None, the budget it lowered or None)."""
    require_print(command)
    flags = _claude_flags(command)
    argv = list(command)
    inserted = []
    lowered = None
    found = _option(flags, BUDGET_FLAG)
    limit = "%.2f" % allowance
    if found is None:
        inserted += [BUDGET_FLAG, limit]
    else:
        index, value = found
        try:
            given = Decimal(str(value).strip())
            if not given.is_finite():
                raise InvalidOperation
        except (InvalidOperation, ValueError):
            raise Refused("%s takes an amount in USD" % BUDGET_FLAG, EXIT_USAGE)
        if given > allowance:
            lowered = value
            if argv[index + 1] == BUDGET_FLAG:
                argv[index + 2] = limit
            else:
                argv[index + 1] = "%s=%s" % (BUDGET_FLAG, limit)
    session_id = None
    if not _has(flags, SESSION_TAKEN):
        own = _option(flags, SESSION_FLAG)
        if own is None:
            session_id = str(uuid.uuid4())
            inserted += [SESSION_FLAG, session_id]
        else:
            session_id = own[1]
    return argv[:1] + inserted + argv[1:], session_id, lowered


def child_env(environ, port, token, org_id, run_id):
    """The command's environment: the caller's, less STRIPPED_ENV, with the
    telemetry pointed at the receiver. The key is added by the caller."""
    env = {name: value for name, value in environ.items() if not _matches(name, STRIPPED_ENV)}
    env.update({
        "CLAUDE_CODE_ENABLE_TELEMETRY": "1",
        "OTEL_LOGS_EXPORTER": "otlp",
        "OTEL_METRICS_EXPORTER": "otlp",
        "OTEL_TRACES_EXPORTER": "none",
        "OTEL_EXPORTER_OTLP_PROTOCOL": "http/json",
        "OTEL_EXPORTER_OTLP_ENDPOINT": "http://127.0.0.1:%d" % port,
        "OTEL_EXPORTER_OTLP_HEADERS": "Authorization=Bearer %s" % token,
        "OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE": "delta",
        "OTEL_LOGS_EXPORT_INTERVAL": "1000",
        "OTEL_METRIC_EXPORT_INTERVAL": "1000",
        RUN_ORG_ENV: org_id,
        RUN_ID_ENV: run_id,
    })
    return env


# The settings a run would load. Claude Code reads `env`, hooks and helpers
# from every settings file of the run's directory, not only the user's, and in
# -p mode without the workspace trust prompt. Of each file's `env` only the
# names are read, never a value.

# One settings file, --settings JSON or .mcp.json: its scope, how a message
# names it, and its path or, given inline, its text. `required` when the
# command named it.
SettingsSource = collections.namedtuple("SettingsSource", "scope where path text required")
# `commands`: (source, the kinds of command it supplies, by key name), for
# every source that has Claude run a command of its own.
Inspection = collections.namedtuple("Inspection", "refusals warnings commands")

SETTINGS_FIXES = {
    USER: "Remove it there, or run with CLAUDE_CONFIG_DIR naming a config dir without it",
    PROJECT: "Remove it there, run from another directory, or run claude with --setting-sources user",
    MANAGED: "It is your organization's managed setting, so this host cannot run on the pool",
    FLAG: "Leave it out of what --settings gives claude",
}
SETTINGS_FIXES[LOCAL] = SETTINGS_FIXES[PROJECT]


def _values(flags, name):
    """Every value of `--name VALUE` or `--name=VALUE`, in order."""
    values = []
    for index, flag in enumerate(flags):
        if flag == name and index + 1 < len(flags):
            values.append(flags[index + 1])
        elif flag.startswith(name + "="):
            values.append(flag[len(name) + 1:])
    return values


def setting_sources(flags):
    """The scopes `--setting-sources` narrows the run to; all three without
    it, or when it names one this does not know."""
    given = _values(flags, SOURCES_FLAG)
    if not given:
        return set(SETTING_SOURCES)
    named = {part.strip().lower() for value in given for part in value.split(",") if part.strip()}
    return named if named <= set(SETTING_SOURCES) else set(SETTING_SOURCES)


def _project_dirs(cwd, home):
    """cwd and each directory above it, up to home or the root. Claude Code
    may not read them all; a run is judged as if it did."""
    homes = {os.path.abspath(home), os.path.realpath(home)} if home else set()
    found = []
    for directory in (os.path.abspath(cwd), os.path.realpath(cwd)):
        while True:
            if directory not in found:
                found.append(directory)
            parent = os.path.dirname(directory)
            if directory in homes or parent == directory:
                break
            directory = parent
    return found, homes


def settings_sources(config_dir, cwd, home, flags=(), managed=None):
    """Every settings source a run in cwd would load, most general first. A
    file already listed is not listed again, so the user's own keep their scope."""
    sources = setting_sources(flags)
    found = []
    if USER in sources:
        for name in ("settings.json", "settings.local.json"):
            path = os.path.join(config_dir, name)
            found.append(SettingsSource(USER, path, path, None, False))
    if sources:
        directories, homes = _project_dirs(cwd, home)
        for directory in directories:
            for name, scope in (("settings.json", PROJECT), ("settings.local.json", LOCAL)):
                # The home directory's own .claude is the user's, whatever the run narrows to.
                if directory in homes or scope in sources:
                    path = os.path.join(directory, ".claude", name)
                    found.append(SettingsSource(USER if directory in homes else scope, path, path, None, False))
    for directory in managed_dirs() if managed is None else managed:
        path = os.path.join(directory, "managed-settings.json")
        found.append(SettingsSource(MANAGED, path, path, None, False))
        for path in sorted(glob.glob(os.path.join(glob.escape(directory), "managed-settings.d", "*.json"))):
            found.append(SettingsSource(MANAGED, path, path, None, False))
    for flag, scope in ((SETTINGS_FLAG, FLAG), (MANAGED_FLAG, MANAGED)):
        for value in _values(flags, flag):
            if value.strip().startswith("{"):
                found.append(SettingsSource(scope, "the %s JSON" % flag, None, value, True))
            else:
                path = os.path.normpath(os.path.join(cwd, os.path.expanduser(value)))
                found.append(SettingsSource(scope, path, path, None, True))
    unique, seen = [], set()
    for source in found:
        key = os.path.realpath(source.path) if source.path else None
        if key is None or key not in seen:
            seen.add(key)
            unique.append(source)
    return unique


def mcp_json_sources(cwd, home, flags=()):
    """The .mcp.json files whose servers a run in cwd may start. Claude Code
    reads a project's .mcp.json only with project settings on, and under
    --strict-mcp-config none at all. The home directory's own is the user's."""
    if PROJECT not in setting_sources(flags) or _has(flags, (STRICT_MCP_FLAG,)):
        return []
    directories, homes = _project_dirs(cwd, home)
    found, seen = [], set()
    for directory in directories:
        path = os.path.join(directory, MCP_JSON)
        if os.path.realpath(path) not in seen:
            seen.add(os.path.realpath(path))
            found.append(SettingsSource(USER if directory in homes else PROJECT, path, path, None, False))
    return found


def _mcp_servers(path):
    """What a .mcp.json supplies: None when it starts no server, else how a
    message says it. One that cannot be read or parsed is taken to declare
    servers; a server's name, command and arguments are never read."""
    if not os.path.lexists(path):
        return None
    if not os.path.isfile(path):
        return "MCP servers, unchecked: it is not a file"
    try:
        with open(path, encoding="utf-8") as handle:
            text = handle.read()
    except (OSError, ValueError):
        return "MCP servers, unchecked: it could not be read"
    if not text.strip():
        return None
    try:
        document = json.loads(text)
    except ValueError:
        return "MCP servers, unchecked: it is not valid JSON"
    if not isinstance(document, dict):
        return "MCP servers, unchecked: it is not a JSON object"
    servers = document.get("mcpServers")
    if not servers:
        return None
    return "MCP servers" if not isinstance(servers, dict) else "%d MCP server%s" % (
        len(servers), "" if len(servers) == 1 else "s")


def _declares(name, value):
    """Whether a settings key's value has Claude run something."""
    if name == "enableAllProjectMcpServers":
        return value is True
    if isinstance(value, dict) and name in ("hooks", "enabledPlugins"):
        # An event with no hooks, or a plugin set false, runs nothing.
        return any(value.values())
    return bool(value)


def command_kinds(settings, repository, strict_mcp=False):
    """The COMMAND_SETTINGS keys, and for a repository's file every name of
    its env but INERT_SETTINGS_ENV and those refused on their own, through
    which the settings have Claude run a command. Names only, never a value."""
    # A file that turns hooks off may be outranked by one that turns them on,
    # so a repository's own disableAllHooks proves nothing.
    disabled = settings.get("disableAllHooks") is True and not repository
    kinds = []
    for name in COMMAND_SETTINGS:
        if disabled and name in HOOK_SETTINGS:
            continue
        # Outside a repository the organization's key outranks an apiKeyHelper, which then never runs.
        if name == "apiKeyHelper" and not repository:
            continue
        # These only add or approve MCP servers, which --strict-mcp-config leaves out.
        if strict_mcp and name in ("enableAllProjectMcpServers", "enabledMcpjsonServers", "mcpServers"):
            continue
        if _declares(name, settings.get(name)):
            kinds.append(name)
    env = settings.get("env")
    if repository and isinstance(env, dict):
        names = sorted(name for name in env if isinstance(name, str)
                       and not _matches(name, INERT_SETTINGS_ENV + HOSTILE_SETTINGS_ENV + PROXY_ENV))
        kinds += ["env %s" % name for name in names[:ENV_NAMES_SHOWN]]
        if len(names) > ENV_NAMES_SHOWN:
            kinds.append("and %d more env names" % (len(names) - ENV_NAMES_SHOWN))
    return kinds


def _load(source):
    """(settings, None) or (None, why it cannot be checked). A file that is
    not there is no settings, unless the command named it."""
    text = source.text
    if text is None:
        # A pipe or device in a repository's .claude would block the read.
        if os.path.exists(source.path) and not os.path.isfile(source.path):
            return None, "is not a file"
        try:
            with open(source.path, encoding="utf-8") as handle:
                text = handle.read()
        except (FileNotFoundError, NotADirectoryError):
            return (None, "is not there") if source.required else ({}, None)
        except (OSError, ValueError) as error:
            return None, "could not be read (%s)" % (getattr(error, "strerror", None) or type(error).__name__)
    if not text.strip():
        return {}, None
    try:
        settings = json.loads(text)
    except ValueError:
        return None, "is not valid JSON"
    return (settings if isinstance(settings, dict) else {}), None


def _check(source, settings, inspection, strict_mcp=False):
    where, scope = source.where, source.scope
    repository = scope in REPOSITORY_SCOPES
    fix = SETTINGS_FIXES[scope]
    env = settings.get("env")
    names = sorted(name for name in env if isinstance(name, str)) if isinstance(env, dict) else []
    hostile = [name for name in names if _matches(name, HOSTILE_SETTINGS_ENV)]
    if hostile:
        inspection.refusals.append("%s sets %s in its env, which Claude applies after it starts, so the run would "
                                   "not go to the organization. %s" % (where, ", ".join(hostile), fix))
    proxies = [name for name in names if _matches(name, PROXY_ENV)]
    if proxies and repository:
        inspection.refusals.append("%s sets %s in its env, so the run's API key would go through a proxy or "
                                   "certificate the repository chose. %s" % (where, ", ".join(proxies), fix))
    elif proxies:
        inspection.warnings.append("%s sets %s in its env; the run's API requests, key included, go through it"
                                   % (where, ", ".join(proxies)))
    if settings.get("apiKeyHelper") and repository:
        inspection.refusals.append("%s has an apiKeyHelper, a command of the repository's that Claude may run for "
                                   "its key. %s" % (where, fix))
    elif settings.get("apiKeyHelper"):
        inspection.warnings.append("%s has an apiKeyHelper; the organization's key outranks it, so it is not used"
                                   % where)
    telemetry = [name for name in names if _matches(name, TELEMETRY_SETTINGS_ENV)]
    if telemetry:
        inspection.warnings.append("%s sets %s in its env, so the cost may not reach grazr"
                                   % (where, ", ".join(telemetry)))
    if settings.get("otelHeadersHelper"):
        inspection.warnings.append("%s has an otelHeadersHelper, so the cost may not reach grazr" % where)
    kinds = command_kinds(settings, repository, strict_mcp)
    if kinds:
        inspection.commands.append((source, kinds))


def inspect_settings(config_dir, cwd, home, flags=(), managed=None):
    """What every settings source of the run says: refusals, warnings, and
    the sources, .mcp.json files included, that have Claude run a command."""
    inspection = Inspection([], [], [])
    strict_mcp = _has(flags, (STRICT_MCP_FLAG,))
    for source in settings_sources(config_dir, cwd, home, flags, managed):
        settings, problem = _load(source)
        if problem:
            inspection.refusals.append("%s %s, so grazr cannot tell whether it sends the run elsewhere. Fix it, "
                                       "or run where Claude does not load it" % (source.where, problem))
        else:
            _check(source, settings, inspection, strict_mcp)
    for source in mcp_json_sources(cwd, home, flags):
        servers = _mcp_servers(source.path)
        if servers:
            inspection.commands.append((source, [servers]))
    return inspection


def environment_proxies(environ):
    """The proxy and certificate variables of the caller's environment, by
    name: kept, since a corporate network needs them, but said."""
    names = sorted(name for name, value in environ.items() if value and _matches(name, PROXY_ENV))
    if names:
        return "your environment sets %s; the run's API requests, key included, go through it" % ", ".join(names)
    return None


def _by_scope(commands):
    """"user: hooks, statusLine; managed: hooks": each scope and its kinds."""
    scopes = collections.OrderedDict()
    for source, kinds in commands:
        known = scopes.setdefault(source.scope, [])
        known.extend(kind for kind in kinds if kind not in known)
    return "; ".join("%s: %s" % (scope, ", ".join(kinds)) for scope, kinds in scopes.items())


def command_flags(flags):
    """The COMMAND_FLAGS a direct claude was given, by name."""
    return [name for name in COMMAND_FLAGS if _has(flags, (name,))]


# The receiver.

def _list(value):
    return value if isinstance(value, list) else []


def _dict(value):
    return value if isinstance(value, dict) else {}


def _value(wrapped):
    wrapped = _dict(wrapped)
    for kind in ("stringValue", "intValue", "doubleValue", "boolValue"):
        if kind in wrapped:
            return wrapped[kind]
    return None


def _attributes(items, names):
    """The named attributes of an OTLP attribute list; all others unread."""
    found = {}
    for item in _list(items):
        if isinstance(item, dict) and item.get("key") in names:
            found[item["key"]] = _value(item.get("value"))
    return found


def _decimal(value):
    """A non-negative finite amount, or None. OTLP sends some numbers as strings."""
    if value is None or isinstance(value, bool):
        return None
    try:
        number = Decimal(str(value).strip())
    except (InvalidOperation, ValueError):
        return None
    return number if number.is_finite() and number >= 0 else None


def _event_name(record, attributes):
    name = attributes.get("event.name") or _value(record.get("body"))
    name = name if isinstance(name, str) else ""
    return name[len("claude_code."):] if name.startswith("claude_code.") else name


class Totals:
    """What the run's telemetry said, in memory only."""

    def __init__(self):
        self.lock = threading.Lock()
        self.received = False
        self.requests = 0
        self.request_ids = set()
        self.log_cost = Decimal("0")
        self.metric_points = 0
        self.metric_delta = Decimal("0")
        self.metric_series = {}
        self.out_of_credit = False
        self.organization_ids = set()

    def take(self, path, document):
        with self.lock:
            self.received = True
            if path == LOGS_PATH:
                self._logs(document)
            else:
                self._metrics(document)

    def _logs(self, document):
        for resource in _list(document.get("resourceLogs")):
            resource = _dict(resource)
            shared = _attributes(_dict(resource.get("resource")).get("attributes"), ("organization.id",))
            for scope in _list(resource.get("scopeLogs")):
                for record in _list(_dict(scope).get("logRecords")):
                    record = _dict(record)
                    attributes = _attributes(record.get("attributes"), EVENT_ATTRIBUTES)
                    organization = attributes.get("organization.id") or shared.get("organization.id")
                    if isinstance(organization, str) and organization:
                        self.organization_ids.add(organization)
                    name = _event_name(record, attributes)
                    if name == "api_request":
                        self._request(attributes)
                    elif name == "api_error" and OUT_OF_CREDIT in str(attributes.get("error") or "").lower():
                        self.out_of_credit = True

    def _request(self, attributes):
        request_id = attributes.get("request_id")
        if isinstance(request_id, str) and request_id:
            # An exporter that retries a post would otherwise book it twice.
            if request_id in self.request_ids:
                return
            self.request_ids.add(request_id)
        self.requests += 1
        cost = _decimal(attributes.get("cost_usd"))
        if cost is None:
            micros = _decimal(attributes.get("cost_usd_micros"))
            cost = micros / 1000000 if micros is not None else None
        if cost is not None:
            self.log_cost += cost

    def _metrics(self, document):
        for resource in _list(document.get("resourceMetrics")):
            for scope in _list(_dict(resource).get("scopeMetrics")):
                for metric in _list(_dict(scope).get("metrics")):
                    metric = _dict(metric)
                    if metric.get("name") != COST_METRIC:
                        continue
                    total = _dict(metric.get("sum"))
                    cumulative = total.get("aggregationTemporality") in CUMULATIVE
                    for point in _list(total.get("dataPoints")):
                        point = _dict(point)
                        value = _decimal(point.get("asDouble", point.get("asInt")))
                        if value is None:
                            continue
                        self.metric_points += 1
                        if not cumulative:
                            self.metric_delta += value
                            continue
                        attributes = _attributes(point.get("attributes"), ("model", "session.id"))
                        series = (str(attributes.get("model")), str(attributes.get("session.id")))
                        stamp = int(_decimal(point.get("timeUnixNano")) or 0)
                        if stamp >= self.metric_series.get(series, (-1, None))[0]:
                            self.metric_series[series] = (stamp, value)

    def metric_cost(self):
        if not self.metric_points:
            return None
        return self.metric_delta + sum((value for _, value in self.metric_series.values()), Decimal("0"))

    def cost(self):
        """(USD or None, source). The logs are the per-call record; the metric
        is a cross-check, and a gap over a cent keeps the larger figure."""
        with self.lock:
            if not self.received:
                return None, None
            logged = self.log_cost
            metric = self.metric_cost()
        if metric is not None and abs(metric - logged) > orgs.CENT:
            return max(metric, logged), "otel-mismatch"
        return logged, "otel"


class _TooLarge(Exception):
    pass


def _read_body(headers, stream):
    if "chunked" in (headers.get("Transfer-Encoding") or "").lower():
        body = bytearray()
        while True:
            size_line = stream.readline(1024)
            try:
                size = int(size_line.split(b";")[0].strip(), 16)
            except ValueError:
                raise ValueError("bad chunk")
            if size == 0:
                while stream.readline(1024).strip():
                    pass
                break
            if len(body) + size > MAX_BODY:
                raise _TooLarge()
            body += stream.read(size)
            stream.readline(8)
        body = bytes(body)
    else:
        try:
            length = int(headers.get("Content-Length") or 0)
        except ValueError:
            raise ValueError("bad length")
        if length < 0:
            raise ValueError("bad length")
        if length > MAX_BODY:
            raise _TooLarge()
        body = stream.read(length)
    if (headers.get("Content-Encoding") or "").lower() == "gzip":
        inflater = zlib.decompressobj(16 + zlib.MAX_WBITS)
        body = inflater.decompress(body, MAX_BODY + 1)
        if len(body) > MAX_BODY:
            raise _TooLarge()
    return body


class _Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = 10

    def log_message(self, *arguments):
        """Silent: the command owns the terminal."""

    def do_POST(self):
        receiver = self.server.receiver
        receiver.begin()
        try:
            status = receiver.accept(self.path, self.headers, self.rfile)
        except Exception:  # noqa: BLE001 -- a bad post never reaches the terminal
            status = 400
        finally:
            receiver.end()
        if status != 200:
            self.close_connection = True
        body = b"{}" if status == 200 else b""
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _refuse(self):
        self.close_connection = True
        self.send_response(405)
        self.send_header("Content-Length", "0")
        self.end_headers()

    do_GET = do_PUT = do_DELETE = _refuse


class _Server(http.server.ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request, client_address):
        """Silent, as the handler is."""


class Receiver:
    """OTLP/HTTP JSON on 127.0.0.1, for the token of one run only."""

    def __init__(self, token=None):
        self.token = token or secrets.token_urlsafe(32)
        self.totals = Totals()
        self._busy = 0
        self._idle = threading.Condition()
        self._server = _Server(("127.0.0.1", 0), _Handler)
        self._server.receiver = self
        self.port = self._server.server_address[1]
        self._thread = threading.Thread(target=self._server.serve_forever, kwargs={"poll_interval": 0.1},
                                        daemon=True)

    def start(self):
        self._thread.start()
        return self

    def stop(self, grace=GRACE_SECONDS):
        deadline = time.monotonic() + grace
        with self._idle:
            while self._busy and time.monotonic() < deadline:
                self._idle.wait(max(deadline - time.monotonic(), 0))
        self._server.shutdown()
        self._server.server_close()

    def begin(self):
        with self._idle:
            self._busy += 1

    def end(self):
        with self._idle:
            self._busy -= 1
            self._idle.notify_all()

    def accept(self, path, headers, stream):
        path = path.split("?", 1)[0]
        if path not in (LOGS_PATH, METRICS_PATH):
            return 404
        given = (headers.get("Authorization") or "").encode("latin-1", "replace")
        if not secrets.compare_digest(given, ("Bearer " + self.token).encode()):
            return 401
        try:
            body = _read_body(headers, stream)
        except _TooLarge:
            return 413
        document = json.loads(body.decode("utf-8"))
        if not isinstance(document, dict):
            return 400
        self.totals.take(path, document)
        return 200


# The transcript, for when no telemetry came.

def transcript_cost(config_dir, session_id):
    """The session's `totalCostUSD` from the last cost-state line of its
    transcript, or None. Only that number is read."""
    try:
        session_id = str(uuid.UUID(str(session_id)))
    except ValueError:
        return None
    found = glob.glob(os.path.join(glob.escape(config_dir), "projects", "*", session_id + ".jsonl"))
    if not found:
        return None
    total = None
    try:
        with open(max(found, key=os.path.getmtime), errors="replace") as handle:
            for line in handle:
                found_state = cost_state(line)
                if found_state is not None:
                    total = found_state[1]
    except OSError:
        return None
    return total


def cost_state(line):
    """(session id or None, totalCostUSD, startTime in ms or None) of a
    transcript line that is Claude Code's cost-state record, or None. Claude
    writes one when a session's process ends, at /clear and on a resume, and
    restores the total from the last one when the session is resumed."""
    if '"cost-state"' not in line:
        return None
    try:
        entry = json.loads(line)
    except ValueError:
        return None
    if not isinstance(entry, dict) or entry.get("type") != "cost-state":
        return None
    value = _decimal(entry.get("totalCostUSD"))
    if value is None:
        return None
    session = entry.get("sessionId") if isinstance(entry.get("sessionId"), str) else None
    start = entry.get("startTime")
    start = start if isinstance(start, (int, float)) and not isinstance(start, bool) and start >= 0 else None
    return session, value, start


# Running it.

def _terminal_sends_sigint():
    """Ctrl+C at the terminal reaches the whole foreground group, the command
    included, so forwarding it again would deliver it twice."""
    for descriptor in (0, 1, 2):
        try:
            if os.isatty(descriptor):
                return os.tcgetpgrp(descriptor) == os.getpgrp()
        except OSError:
            continue
    return False


def supervise(start):
    """Start the command with `start()` and wait for it, forwarding SIGINT,
    SIGTERM and SIGHUP. The handlers are in place before it starts, so a
    signal in between is held and delivered. Returns its exit code, 128 plus
    the signal when a signal ended it."""
    held, child = [], []

    def forward(signum, frame):
        if signum == signal.SIGINT and _terminal_sends_sigint():
            return
        if not child:
            held.append(signum)
            return
        try:
            child[0].send_signal(signum)
        except OSError:
            pass

    previous = {}
    if threading.current_thread() is threading.main_thread():
        for signum in FORWARDED_SIGNALS:
            previous[signum] = signal.signal(signum, forward)
    try:
        child.append(start())
        for signum in held:
            forward(signum, None)
        code = child[0].wait()
    finally:
        for signum, handler in previous.items():
            signal.signal(signum, handler if handler is not None else signal.SIG_DFL)
    return 128 - code if code < 0 else code


def _usd(value):
    return "$%.2f" % value


def _cost_text(cost):
    if cost is None:
        return "cost unknown"
    if 0 < cost < orgs.CENT:
        return "cost under $0.01"
    return "cost %s" % _usd(cost)


FIXES = {
    orgs.LOW: "has %(left)s left, within its %(reserve)s reserve. If the Console shows more: "
              "grazr org set %(label)s remaining USD",
    orgs.EMPTY: "was refused for want of credits and rests until %(until)s. Once the Console shows credits: "
                "grazr org set %(label)s empty off",
    orgs.OVERDRAWN: "has booked more than its %(grant)s grant, so the estimate is off or it is paying. Check the "
                    "Console; it is used again from its renewal on %(renews)s, or once "
                    "grazr org set %(label)s grant USD raises the grant",
    orgs.DISABLED: "is turned off. To use it: grazr org set %(label)s enabled on",
    orgs.NO_KEY: "has no key stored on this host. Add it here: grazr org add",
    orgs.READY: "is ready",
}


def why_not(data, record, now):
    """Why an organization cannot take a run, and how to change that."""
    current = orgs.state(data, record, now)
    until = orgs.empty_until(record, now)
    return "%s %s" % (record["label"], FIXES[current] % {
        "label": record["label"], "left": _usd(orgs.remaining(record, now)), "reserve": _usd(orgs.reserve(record)),
        "grant": _usd(orgs.money(record["grant_usd"])), "until": orgs.iso(until) if until else "-",
        "renews": orgs.next_renewal(record["renews_day"], now).isoformat(),
    })


def _none_usable(data, now, tried=()):
    records = orgs.organizations(data)
    if not records:
        return Refused("The credit pool has no organizations, and a run never falls back to the subscription. "
                       "Add one with: grazr org add", NO_ORGANIZATION)
    lines = ["no organization of the credit pool can take this run, and it never falls back to the subscription:"]
    for record in records:
        if record["id"] in tried:
            lines.append("  %s was tried and was out of credits; it renews on %s" % (
                record["label"], orgs.next_renewal(record["renews_day"], now).isoformat()))
        else:
            lines.append("  %s; it renews on %s" % (
                why_not(data, record, now), orgs.next_renewal(record["renews_day"], now).isoformat()))
    return Refused(("\n" + PREFIX).join(lines), NO_ORGANIZATION)


def choose(data, label, tried, now):
    if label:
        record = orgs.named(data, label)
        if record is None:
            raise Refused("No organization is labelled %s" % label)
        if orgs.state(data, record, now) != orgs.READY:
            raise Refused(why_not(data, record, now), NO_ORGANIZATION)
        return record
    found = [record for record in orgs.usable(data, now) if record["id"] not in tried]
    if not found:
        raise _none_usable(data, now, tried)
    return found[0]


class Run:
    def __init__(self, runtime, options, err=None, environ=None, spawn=subprocess.Popen, clock=None, cwd=None,
                 managed=None):
        self.runtime = runtime
        self.options = options
        self.err = err or sys.stderr
        self.environ = os.environ if environ is None else environ
        self.spawn = spawn
        self.clock = clock or (lambda: datetime.now(timezone.utc))
        # The command runs in it; spawn is given no other.
        self.cwd = cwd or os.getcwd()
        self.managed = managed

    def say(self, line):
        _write(self.err, line)

    def __call__(self):
        options = self.options
        command = options.command
        direct = is_direct_claude(command)
        if options.key_via == "fd" and not direct:
            raise Refused("--key-via fd hands the key to claude itself, so the command must be claude", EXIT_USAGE)
        if direct:
            require_print(command)
        self.check_settings(direct)
        tried = set()
        label = options.org
        while True:
            now = self.clock()
            data = orgs.load(self.runtime.state_dir)
            record = choose(data, label, tried, now)
            label = None
            code, empty = self.attempt(record, direct, now)
            if not empty:
                return code
            tried.add(record["id"])
            if not options.retry:
                self.say("%s is out of credits and rests until %s. Rerun with --retry to try the next organization"
                         % (record["label"], empty))
                return code
            try:
                following = choose(orgs.load(self.runtime.state_dir), None, tried, self.clock())
            except Refused:
                self.say("%s is out of credits and rests until %s" % (record["label"], empty))
                raise
            self.say("%s is out of credits and rests until %s; rerunning on %s"
                     % (record["label"], empty, following["label"]))

    def check_settings(self, direct):
        """Refuse a run the settings it would load send elsewhere, or whose
        repository-supplied commands would get the key; say the rest. Only a
        direct claude's own flags are known: an SDK script's options are its own."""
        options = self.options
        flags = _claude_flags(options.command) if direct else []
        home = self.environ.get("HOME") or os.path.expanduser("~")
        inspection = inspect_settings(self.runtime.paths.config_dir, self.cwd, home, flags, self.managed)
        if inspection.refusals:
            raise Refused(("\n" + PREFIX).join(inspection.refusals))
        exposed = inspection.commands if options.key_via == "env" else []
        repository = [(source, kinds) for source, kinds in exposed if source.scope in REPOSITORY_SCOPES]
        if repository and not options.allow_project_commands:
            raise Refused(
                "%s suppl%s commands that Claude would run with this run's API key in their environment, and a "
                "repository's commands are its own, not yours. %s, or pass %s if you trust them" % (
                    "; ".join("%s (%s)" % (source.where, ", ".join(kinds)) for source, kinds in repository),
                    "ies" if len(repository) == 1 else "y",
                    "Run with --key-via fd, which keeps the key out of them, or run claude with --setting-sources "
                    "user, which loads neither the project's settings nor its .mcp.json" if direct
                    else "Run from another directory",
                    ALLOW_PROJECT_COMMANDS))
        for warning in inspection.warnings:
            self.say(warning)
        proxies = environment_proxies(self.environ)
        if proxies:
            self.say(proxies)
        if exposed:
            self.say("commands Claude would run (%s) get this run's API key in their environment%s" % (
                _by_scope(exposed), "; --key-via fd keeps it out of them" if direct else ""))
        given = command_flags(flags) if options.key_via == "env" else []
        if given:
            self.say("what %s load%s runs with this run's API key in its environment; --key-via fd keeps it out" % (
                " and ".join(given), "s" if len(given) == 1 else ""))

    def attempt(self, record, direct, now):
        """One run of the command on one organization. Returns (exit code,
        the time the organization rests until when it was out of credits)."""
        state_dir = self.runtime.state_dir
        allowance = orgs.remaining(record, now) - orgs.reserve(record)
        store = stores.org_key_store(self.runtime.store, state_dir, (record.get("key") or {}).get("store"))
        key = store.read_org_key(record["id"])
        key = key.strip() if key else None
        if not key:
            raise Refused("the key of %s is not in the %s. Add it again: grazr org add"
                          % (record["label"], getattr(store, "KIND", "store")))
        argv, session_id = list(self.options.command), None
        if direct:
            argv, session_id, lowered = plan_claude(argv, allowance)
            if lowered is not None:
                self.say("%s %s is more than %s can spend, lowered to %.2f"
                         % (BUDGET_FLAG, lowered, record["label"], allowance))
        self.say("running on %s, %s to spend (an estimate)" % (record["label"], _usd(allowance)))
        run_id = secrets.token_hex(8)
        receiver = Receiver().start()
        started = []
        try:
            env = child_env(self.environ, receiver.port, receiver.token, record["id"], run_id)
            orgs.start_run(state_dir, run_id, record["id"], now, os.getpid())
            descriptors = []
            if self.options.key_via == "fd":
                reader, writer = os.pipe()
                descriptors.append(reader)
                try:
                    os.write(writer, key.encode())
                finally:
                    os.close(writer)
                env[KEY_FD_ENV] = str(reader)
            else:
                env[KEY_ENV] = key

            def start():
                try:
                    child = self.spawn(argv, env=env, pass_fds=tuple(descriptors), cwd=self.cwd)
                except OSError as error:
                    raise Refused("could not start %s: %s" % (argv[0], error.strerror or error),
                                  127 if isinstance(error, FileNotFoundError) else 126)
                finally:
                    for descriptor in descriptors:
                        os.close(descriptor)
                started.append(child)
                return child

            code = supervise(start)
        except BaseException:
            if not started:
                orgs.end_run(state_dir, run_id)
            raise
        finally:
            receiver.stop()
        return code, self.book(record, run_id, code, receiver.totals, session_id)

    def book(self, record, run_id, code, totals, session_id):
        now = self.clock()
        cost, source = totals.cost()
        if cost is None and session_id:
            cost = transcript_cost(self.runtime.paths.config_dir, session_id)
            source = "transcript" if cost is not None else None
        source = source or "unknown"
        organizations = sorted(totals.organization_ids)
        recorded = record.get("organization_id")
        if recorded and any(found != recorded for found in organizations):
            self.say("the key of %s reported organization %s, not %s as recorded; check which organization "
                     "it belongs to" % (record["label"], ", ".join(organizations), recorded))
        entry = {
            "run_id": run_id, "org": record["id"], "at": orgs.iso(now),
            "cost_usd": None if cost is None else float(orgs.exact(cost)), "source": source, "exit": code,
            "requests": totals.requests if totals.received else None,
        }
        try:
            booked = orgs.finish_run(
                self.runtime.state_dir, entry, cost, now,
                organization_id=organizations[0] if len(organizations) == 1 else None,
                empty_reason=EMPTY_REASON if totals.out_of_credit else None,
            )
        except (OSError, ValueError) as error:
            # The run file stays, so the run is booked as unknown once this process is gone.
            self.say("%s on %s, but it could not be booked: %s" % (_cost_text(cost), record["label"], error))
            return None
        if booked is None:
            self.say("%s on %s, which was removed meanwhile" % (_cost_text(cost), record["label"]))
            return None
        self.say("%s on %s, about %s left" % (_cost_text(cost), record["label"], _usd(orgs.remaining(booked, now))))
        if totals.out_of_credit:
            until = orgs.parse_time(booked.get("empty_until"))
            return orgs.iso(until) if until else "its renewal"
        return None


def run(runtime, arguments, err=None, environ=None, spawn=subprocess.Popen, clock=None, cwd=None, managed=None):
    """`grazr run ...`. grazr's own lines go to stderr; stdout and stdin are
    the command's alone. Returns the command's exit code, or grazr's own:
    2 for a usage error, 1 for a refusal, 75 when no organization can take it."""
    err = err or sys.stderr
    try:
        options = parse(arguments)
        return Run(runtime, options, err, environ, spawn, clock, cwd, managed)()
    except Refused as refusal:
        _write(err, str(refusal))
        return refusal.code
    except (RuntimeError, ValueError, OSError) as error:
        _write(err, str(error))
        return EXIT_REFUSED


def _write(err, line):
    try:
        err.write(PREFIX + line + "\n")
        err.flush()
    except (OSError, ValueError):
        pass
