#!/bin/sh
#
# What a session this module started runs as its status line: the person's own status line,
# unchanged, and then — out of the way — Claude Code's status line JSON to this module, which is
# where the context meter's exact window and live cost come from (see meter.ts), and the
# subscription allowance's `rate_limits` (see usage.ts).
#
#   /bin/sh statusline.sh        (Claude Code runs it; its JSON is on stdin)
#
# It is the `statusLine` of the session's own `--settings` (`statusLine` in program.ts), copied
# into the plugin folder this module assembles for the session, beside `kehikot/token`,
# `kehikot/origin` and `kehikot/registration` (see context.sh). `kehikot/statusline` holds the
# person's own status line command, as their settings say it, when they have one; `kehikot/compose`
# holds the runtime this module runs under, when it is to print its own line instead (with
# "Status line in sessions" on, the default).
#
#   - The person's line first, and byte for byte: their command is given exactly the JSON
#     Claude Code gave this one, in the same environment and folder, run by bash as Claude Code
#     runs a status line command; what it prints goes straight out, and its exit status is this
#     script's. With no command of theirs, this module's own line (`statusline-line.mjs`: context,
#     the weekly and five-hour allowance, the model) when `kehikot/compose` names a runtime that
#     runs it, and nothing otherwise; a failure of it prints nothing.
#   - Then the JSON is posted, in the background, with nothing of its output on the status line:
#     the token goes to curl on a pipe, never on a command line; only to this computer (the
#     origin must be loopback, and no proxy is used); at most two seconds; every failure is
#     silence. Of what it sends, this module keeps numbers, the session id and the model's name.

dir=$(/usr/bin/dirname "$0")
here=$dir/kehikot
own=$(/bin/cat "$here/statusline" 2>/dev/null)
compose=
[ -n "$own" ] || compose=$(/bin/cat "$here/compose" 2>/dev/null)
shell=/bin/bash
[ -x "$shell" ] || shell=/bin/sh

# What Claude Code gave, kept in the shell (at most 256 KB; its status line JSON is a few) and handed
# on from there: no file is made for it, since this runs every time the status line is drawn and a
# work machine's antivirus scans every file made.
# (The x keeps a final newline, which $(...) would drop.)
json=$(/usr/bin/head -c 262144; printf x)
json=${json%x}
/bin/cat >/dev/null

said=0
if [ -n "$own" ]; then
  printf '%s' "$json" | "$shell" -c "$own"
  said=$?
elif [ -n "$compose" ] && [ -x "$compose" ]; then
  # From the plugin folder, so that a runtime reads no bunfig.toml or .env of the project's.
  printf '%s' "$json" | (cd "$dir" 2>/dev/null && exec "$compose" ./statusline-line.mjs) 2>/dev/null
fi

(
  token=$(/bin/cat "$here/token" 2>/dev/null)
  origin=$(/bin/cat "$here/origin" 2>/dev/null)
  curl=/usr/bin/curl
  sed=/usr/bin/sed
  ok=1
  case $token in '' | *[!A-Za-z0-9_-]*) ok=0 ;; esac
  [ ${#token} -le 64 ] || ok=0
  # Kehikot's launch key (protocol 2.148.0), which the module's doors ask of every write: from this
  # session's environment, checked for its spelling, sent on curl's config pipe, never argv.
  launch=${KEHIKOT_LAUNCH_SECRET-}
  case $launch in *[!A-Za-z0-9_-]*) launch= ;; esac
  [ -x "$curl" ] && [ -x "$sed" ] || ok=0
  session=$(printf '%s' "$json" | /usr/bin/tr -d '\n\r' | "$sed" -n 's/.*"session_id" *: *"\([0-9a-f-]\{36\}\)".*/\1/p')
  case $session in '' | *[!0-9a-f-]*) ok=0 ;; esac
  post() {
    case $1 in http://127.0.0.1:[0-9]*) ;; *) return 1 ;; esac
    # The token on one pipe (curl's config, fd 3), the JSON on another (stdin): neither on a command line.
    { printf 'header = "x-module-ticket: %s"\n' "$token"; [ -z "$launch" ] || printf 'header = "authorization: Bearer %s"\n' "$launch"; } | {
      printf '%s' "$json" |
        "$curl" -q --config /dev/fd/3 --silent --fail --max-time 2 --connect-timeout 1 --noproxy '*' \
          --header 'content-type: application/json' --data-binary @- \
          --request POST "$1/api/status?session=$session" >/dev/null 2>&1
    } 3<&0
  }
  if [ "$ok" = 1 ] && ! post "$origin" && [ -f "$here/registration" ]; then
    # The module may have moved to another port since this session started; its registration says where.
    reg=$(/bin/cat "$here/registration" 2>/dev/null)
    if [ -f "$reg" ]; then
      url=$("$sed" -n 's/.*"url"[[:space:]]*:[[:space:]]*"\(http:\/\/127\.0\.0\.1:[0-9]*\)".*/\1/p' "$reg" | /usr/bin/head -n 1)
      [ -n "$url" ] && [ "$url" != "$origin" ] && post "$url"
    fi
  fi
) </dev/null >/dev/null 2>&1 &

exit $said
