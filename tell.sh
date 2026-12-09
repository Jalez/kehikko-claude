#!/bin/sh
#
# What a session's program runs to say what it is doing: one word to this
# module's own server, over loopback, and nothing else.
#
#   /bin/sh tell.sh <event>
#
# It is run by the program in the pty, as one of its hooks (see `reports` in
# program.ts and "Told, not read" in live.ts), and it is written to be the
# least a thing run from inside somebody's agent can be:
#
#   - It says the EVENT'S NAME, which is this script's own argument, and the
#     SESSION, which this module put in the environment when it started the
#     pty. Of what the program supplies on standard input — the prompt, the
#     tool's input, the last answer — nothing is carried, and nothing is read
#     but two things at their moments: on `Stop`, how many background tasks the
#     program says are still running. That is counted here, from the
#     `background_tasks` list of the payload (the tasks that are running or
#     pending: no other kind is listed), and only the NUMBER, up to 99, leaves
#     this script. On `SubagentStart` and `SubagentStop`, the subagent's id and
#     type, each checked for its spelling. On `Stop`, also how many scheduled
#     wake-ups it has (`session_crons`) and whether this turn already went on
#     because of a stop hook (`stop_hook_active`): a number and a yes. No other
#     word of those payloads is sent, stored or shown.
#   - The exceptions are `PermissionDenied` (auto mode's permission check
#     refused an action) and `PermissionRequest` (a permission question is on
#     screen): the payload is handed to this module's server as it is, on a
#     pipe, because the person is to be shown the specific ask — the tool, a
#     short form of the action, the reason. The server keeps a few words of
#     those three and nothing else (`refusalOf` in the protocol).
#   - Nothing is interpolated into a command. The three values come from this
#     module's own environment, each is checked for its exact spelling before
#     it is used, and the secret never appears on a command line: it goes to
#     curl on a pipe, so `ps` does not show it.
#   - It can only ever speak to this computer. The address is not taken from
#     the environment — only a port number is, and it is digits or nothing —
#     because a project's own settings may set variables for the program it
#     runs in, and a whole address from there would be somewhere to send the
#     secret. No proxy is used, whatever the environment says about one.
#   - It never holds the program up: two seconds at most, and every outcome is
#     exit 0. It prints nothing — what a hook prints can be read by the program
#     as an instruction — with one exception whose words are all this script's
#     own: on `Stop`, when the server answers the one word `send-back` (the
#     person's "Remind the agent to say how its turn ended", on by default), it
#     prints a fixed block that tells the agent to say it finished, ask, or set
#     up a wake before it stops. Never when the turn already went on because of
#     a stop hook.
#
# A server that is gone, a curl that is missing, a variable that is absent:
# all the same, silently nothing. The session then has no state, which is
# what it had before this existed.

event=${1-}
port=${KEHIKOT_TELL_PORT-}
secret=${KEHIKOT_TELL_SECRET-}
session=${KEHIKOT_TELL_SESSION-}

case $event in '' | *[!A-Za-z]*) exit 0 ;; esac
case $port in '' | *[!0-9]*) exit 0 ;; esac
case $secret in '' | *[!0-9a-f]*) exit 0 ;; esac
case $session in '' | *[!0-9a-f-]*) exit 0 ;; esac
# Kehikot's launch key (protocol 2.148.0), which the module's doors ask of every write: in this session's
# environment when Kehikot started it, checked for its spelling, and sent on curl's config pipe, never argv.
launch=${KEHIKOT_LAUNCH_SECRET-}
case $launch in *[!A-Za-z0-9_-]*) launch= ;; esac
config() {
  printf 'header = "x-module-ticket: %s"\n' "$secret"
  [ -z "$launch" ] || printf 'header = "authorization: Bearer %s"\n' "$launch"
}
[ ${#port} -le 5 ] && [ ${#secret} -le 128 ] && [ ${#session} -le 64 ] && [ ${#event} -le 40 ] || exit 0

# By its full name, so that nothing a project puts on PATH is run in its place.
curl=/usr/bin/curl
[ -x "$curl" ] || exit 0

# On Stop only: how many background tasks are still running, as a number. The payload is one line of
# JSON; its `background_tasks` array is followed by `session_crons`, and every task in it carries
# exactly one "status" of its own (strings inside it are escaped, so a quoted `"status":"` is only ever
# a real key). Anything unclear is no count, which is what a turn's end meant before this was asked.
background=
crons=
again=
if [ "$event" = Stop ] && [ ! -t 0 ]; then
  grep=/usr/bin/grep
  wc=/usr/bin/wc
  if [ -x "$grep" ] && [ -x "$wc" ]; then
    body=$(/usr/bin/head -c 262144 2>/dev/null | /usr/bin/tr -d '\n\r')
    case $body in
      *'"background_tasks":'*)
        rest=${body##*'"background_tasks":'}
        tasks=${rest%%,\"session_crons\"*}
        n=$(printf '%s' "$tasks" | "$grep" -o '"status": *"' | "$wc" -l)
        n=$((n + 0)) 2>/dev/null || n=
        if [ -n "$n" ]; then
          [ "$n" -gt 99 ] && n=99
          background=$n
        fi
        ;;
    esac
    # The scheduled wake-ups, the same way: `session_crons` is the last array, and each of its entries
    # carries exactly one "schedule" of its own.
    case $body in
      *'"session_crons":'*)
        rest=${body##*'"session_crons":'}
        n=$(printf '%s' "$rest" | "$grep" -o '"schedule": *"' | "$wc" -l)
        n=$((n + 0)) 2>/dev/null || n=
        if [ -n "$n" ]; then
          [ "$n" -gt 99 ] && n=99
          crons=$n
        fi
        ;;
    esac
    # Whether this turn already went on because of a stop hook: then it is never sent back again.
    case $body in *'"stop_hook_active":true'* | *'"stop_hook_active": true'*) again=1 ;; esac
  fi
fi
extra=
[ -n "$background" ] && extra="&background=$background"
[ -n "$crons" ] && extra="$extra&crons=$crons"
[ -n "$again" ] && extra="$extra&again=1"

# On SubagentStart and SubagentStop only: the subagent's id and type, each checked for its exact
# spelling, and nothing else of the payload. The module reads what the subagent was asked to do
# (its description) from the sidecar Claude Code keeps beside its record, never from here. A key
# inside a quoted string is escaped (\"agent_id\"), so only the payload's own key matches.
if { [ "$event" = SubagentStart ] || [ "$event" = SubagentStop ]; } && [ ! -t 0 ]; then
  body=$(/usr/bin/head -c 262144 2>/dev/null | /usr/bin/tr -d '\n\r')
  agent=$(printf '%s' "$body" | /usr/bin/sed -n 's/.*"agent_id": *"\([A-Za-z0-9_-]\{1,64\}\)".*/\1/p')
  kind=$(printf '%s' "$body" | /usr/bin/sed -n 's/.*"agent_type": *"\([A-Za-z0-9:._-]\{1,64\}\)".*/\1/p')
  case $agent in '' | *[!A-Za-z0-9_-]*) exit 0 ;; esac
  case $kind in *[!A-Za-z0-9:._-]*) kind= ;; esac
  extra="&agent=$agent"
  [ -n "$kind" ] && extra="$extra&type=$kind"
fi

url="http://127.0.0.1:$port/api/state?event=$event&session=$session$extra"

# On PermissionDenied and PermissionRequest only: the payload, as it is, to the server (see the top). The
# secret goes to curl on its standard input as before; the payload on descriptor 3, a pipe, never a file or
# an argument.
if { [ "$event" = PermissionDenied ] || [ "$event" = PermissionRequest ]; } && [ ! -t 0 ]; then
  /usr/bin/head -c 61440 2>/dev/null | {
    config |
      "$curl" -q --config - --silent --max-time 2 --connect-timeout 1 --noproxy '*' --output /dev/null \
        --header 'content-type: application/json' --data-binary @/dev/fd/3 \
        --request POST "$url" >/dev/null 2>&1
  } 3<&0
  exit 0
fi

said=$(config |
  "$curl" -q --config - --silent --max-time 2 --connect-timeout 1 --noproxy '*' --output - \
    --request POST "$url" 2>/dev/null | /usr/bin/head -c 16)

# The person's "Remind the agent to say how its turn ended", and only in this script's own words.
if [ "$event" = Stop ] && [ -z "$again" ] && [ "$said" = send-back ]; then
  printf '%s\n' '{"decision":"block","reason":"Kehikot: your turn is ending without saying how. Before you stop, do one of these on the Claude module'"'"'s MCP server (kehikko-claude): if the work is done, call tell_finished with event \"done\"; if you need the person, ask in your reply, ending with the question on its own line, and call tell_finished with event \"needs-decision\" and label set to that line; if you are waiting on something, set up a wake first (a background task, or a queued run that notifies this session). Then stop."}'
fi

exit 0
