#!/bin/sh
#
# What a session this module started runs at its start and at each prompt, to be
# told where it is: its place and the modules on its kehikko (see context.ts).
#
#   /bin/sh context.sh <SessionStart|UserPromptSubmit|SubagentStart>
#
# At SubagentStart (a subagent the session starts with its Agent tool) it is told what a subagent is
# told (`subagentNotes`, protocol 2.61.0): the place, what the modules on the kehikko say to agents,
# and the guards there — a subagent starts with only its brief.
#
# It is a hook of the session's own plugin (`hooks/hooks.json` in the folder
# this module assembles for the session, `sessionPlugin` in skills.ts), copied
# into that folder beside `kehikot/token`, `kehikot/origin` and
# `kehikot/registration`, which this module wrote there 0600 for this one
# session. Claude Code adds what a SessionStart or UserPromptSubmit hook prints
# as JSON (`hookSpecificOutput.additionalContext`) to what the model is given
# (measured on 2.1.309 with a scratch config); that is the whole point of it,
# so unlike tell.sh this one prints — and only the answer of this module's own
# server, only when it is that answer.
#
#   - At prompts only the session id and explicit decision commands go to the local module.
#   - Except at PermissionRequest (a permission question is up, and in a
#     background run nobody sees it): then the payload goes as it is, at most
#     60 KiB, in the request's body to this module's own server, which keeps a
#     few words of the tool and its command (`waitingOf` in live.ts) to say what
#     the run waits for. Nothing is printed: the question is the person's.
#   - The token goes to curl on a pipe, never on a command line.
#   - It speaks only to this computer: the origin is checked to be loopback,
#     and no proxy is used.
#   - It never holds the session up for long and never fails it: four seconds
#     at most, every outcome is exit 0, and anything that is not this module's
#     answer is nothing.
#
# A server that is gone, a curl that is missing, a file that is absent: all the
# same, silently nothing. The session then starts as it did before this existed.

event=${1-}
case $event in SessionStart | UserPromptSubmit | SubagentStart | PostToolUse | PermissionRequest) ;; *) exit 0 ;; esac

here=$(/usr/bin/dirname "$0")/kehikot
token=$(/bin/cat "$here/token" 2>/dev/null)
origin=$(/bin/cat "$here/origin" 2>/dev/null)
case $token in '' | *[!A-Za-z0-9_-]*) exit 0 ;; esac
[ ${#token} -le 64 ] || exit 0
# Kehikot's launch key (protocol 2.148.0), which the module's doors ask of every write: in this session's
# environment when Kehikot started it, checked for its spelling, and sent on curl's config pipe, never argv.
launch=${KEHIKOT_LAUNCH_SECRET-}
case $launch in *[!A-Za-z0-9_-]*) launch= ;; esac

curl=/usr/bin/curl
sed=/usr/bin/sed
[ -x "$curl" ] && [ -x "$sed" ] || exit 0

# The hook's input is one line of JSON. Inside its strings a quote is escaped, so a
# quoted key followed by a colon is only ever a real key (the prompt cannot fake one).
input=$(/usr/bin/head -c 262144 2>/dev/null | /usr/bin/tr -d '\n\r')
session=$(printf '%s' "$input" | "$sed" -n 's/.*"session_id" *: *"\([0-9a-f-]\{36\}\)".*/\1/p')
case $session in '' | *[!0-9a-f-]*) exit 0 ;; esac
# Between tool calls (Jalez/kehikko#558): a subagent's own tool call is not the session's turn; what waits is
# told to the session itself. As in tell.sh, only the payload's own "agent_id" key matches.
if [ "$event" = PostToolUse ]; then
  case $input in *'"agent_id":'*) exit 0 ;; esac
fi

config() {
  printf 'header = "x-module-ticket: %s"\n' "$token"
  [ -z "$launch" ] || printf 'header = "authorization: Bearer %s"\n' "$launch"
}

# Decode only possible commands, and send just the two fields the door needs.
# A note quoting a reply, a subagent hook or incomplete JSON cannot supply one.
decision=
if [ "$event" = UserPromptSubmit ]; then
  case $input in
    *'"reply '*|*'"cancel '*|*'"supersede '*)
      decision=$(printf '%s' "$input" | /usr/bin/perl -T -MJSON::PP -e '
        my $hook = decode_json(<STDIN>);
        exit if exists $hook->{agent_id} || $hook->{session_id} ne $ARGV[0];
        my $code = qr/(?:[0-9a-f]{8}(?:-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})?|legacy-[0-9]{1,16})/;
        my $text = $hook->{prompt};
        exit if ref($text) || $text !~ /\A(?:reply $code \s*\S.*|cancel $code|supersede $code $code)\s*\z/s;
        print encode_json({ session_id => $ARGV[0], prompt => $text });
      ' "$session" 2>/dev/null)
      ;;
  esac
fi

ask() {
  case $1 in http://127.0.0.1:[0-9]*) ;; *) return 1 ;; esac
  if [ -n "$decision" ]; then
    printf '%s' "$decision" | {
      config |
        "$curl" -q --config - --silent --fail --max-time 4 --connect-timeout 1 --noproxy '*' \
          --header 'content-type: application/json' --data-binary @/dev/fd/3 \
          --request POST "$1/api/context?event=$event&session=$session" 2>/dev/null
    } 3<&0
    return $?
  fi

  # The payload on descriptor 3, a pipe, never a file or an argument; the token on standard input as always.
  if [ "$event" = PermissionRequest ]; then
    printf '%s' "$input" | /usr/bin/head -c 61440 | {
      config |
        "$curl" -q --config - --silent --fail --max-time 4 --connect-timeout 1 --noproxy '*' --output /dev/null \
          --header 'content-type: application/json' --data-binary @/dev/fd/3 \
          --request POST "$1/api/context?event=$event&session=$session" 2>/dev/null
    } 3<&0
    return
  fi
  config |
    "$curl" -q --config - --silent --fail --max-time 4 --connect-timeout 1 --noproxy '*' \
      --request POST "$1/api/context?event=$event&session=$session" 2>/dev/null
}

# Kehikot's stable address for this module first (`kehikot/stable`, the host's `/m/<this module>`, which
# follows it to whatever port it bound), then the origin it served on, then what its registration says now.
stable=$(/bin/cat "$here/stable" 2>/dev/null)
said=
asked=1
[ -n "$stable" ] && said=$(ask "$stable") && asked=0
if [ "$asked" -ne 0 ]; then
  said=$(ask "$origin")
  asked=$?
fi
if [ "$asked" -ne 0 ] && [ -f "$here/registration" ]; then
  reg=$(/bin/cat "$here/registration" 2>/dev/null)
  if [ -f "$reg" ]; then
    url=$("$sed" -n 's/.*"url"[[:space:]]*:[[:space:]]*"\(http:\/\/127\.0\.0\.1:[0-9]*\)".*/\1/p' "$reg" | /usr/bin/head -n 1)
    [ -n "$url" ] && [ "$url" != "$origin" ] && said=$(ask "$url")
  fi
fi

case $said in '{"hookSpecificOutput":'*) printf '%s\n' "$said" ;; esac
exit 0
