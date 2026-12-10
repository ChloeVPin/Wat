# wat shell hook (bash) -- install with:  eval "$(wat init bash)"
# Records each interactive command as one JSON line in $WAT_HOME/history.jsonl.
# Pure builtins on the hot path (one subshell for `history 1`); never runs node.
# A failed command also nudges the running wat app over 127.0.0.1 (bash's own
# /dev/tcp, no fork); WAT_NUDGE=0 turns it off.

__wat_json_escape() { # $1 -> REPLY (JSON string body, without the quotes)
  local s=$1 i c h
  s=${s//\\/\\\\}
  s=${s//\"/\\\"}
  s=${s//$'\n'/\\n}
  s=${s//$'\t'/\\t}
  s=${s//$'\r'/\\r}
  if [[ $s == *[[:cntrl:]]* ]]; then
    for i in 1 2 3 4 5 6 7 8 11 12 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 127; do
      printf -v h '%04x' "$i"
      # shellcheck disable=SC2059
      printf -v c "\\x${h:2}"
      s=${s//"$c"/\\u$h}
    done
  fi
  REPLY=$s
}

# Clock without forking: EPOCHREALTIME (bash 5+), printf %(%s)T (4.2+). Older
# bash (macOS /bin/bash 3.2) has $SECONDS, which counts wall-clock seconds
# (time(2) minus the shell's start): date(1) once gives its distance from the
# epoch, and every command after that is a sum, to the second.
if [[ -n ${EPOCHREALTIME-} ]]; then
  __wat_clock='rt'
elif ((BASH_VERSINFO[0] > 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 2))); then
  __wat_clock='printf'
else
  __wat_clock='date'
fi

__wat_now_ms() { # -> __wat_now (epoch milliseconds)
  case $__wat_clock in
    rt)
      __wat_now=${EPOCHREALTIME/[.,]/}
      __wat_now=${__wat_now%???}
      ;;
    printf)
      printf -v __wat_now '%(%s)T' -1
      __wat_now=${__wat_now}000
      ;;
    *)
      [[ -n ${__wat_epoch-} ]] || __wat_epoch=$(($(command date +%s) - SECONDS))
      __wat_now=$((__wat_epoch + SECONDS))000
      ;;
  esac
}

__wat_nudge() { # $1 = WAT_HOME, $2 = exit status, $3 = history id, $4 = command line
  [[ ${WAT_NUDGE-} != 0 ]] || return 0
  case $2 in 0 | 130 | 141 | 146 | 148) return 0 ;; esac
  # Exit 1 from a test or a search is an answer, not a failure.
  case ${4%%[[:space:]]*} in
    grep | egrep | fgrep | rg | ag | ack | diff | cmp | test | '[' | '[[' | false | which | type | command | pgrep | pidof | man) [[ $2 != 1 ]] || return 0 ;;
    wat) return 0 ;;
  esac
  local re='\|&?[[:space:]]*wat([[:space:]]|$)' rt=$1/runtime.json json= port token body
  [[ ! $4 =~ $re ]] || return 0
  [[ -f $rt ]] || return 0
  IFS= read -r json <"$rt" 2>/dev/null
  re='"port":([0-9]{1,5})[,}]'
  [[ $json =~ $re ]] || return 0
  port=${BASH_REMATCH[1]}
  re='"token":"([A-Za-z0-9._~-]+)"'
  [[ $json =~ $re ]] || return 0
  token=${BASH_REMATCH[1]}
  body="{\"id\":\"$3\",\"exit\":$2}"
  { printf 'POST /nudge HTTP/1.1\r\nHost: 127.0.0.1:%s\r\nAuthorization: Bearer %s\r\nContent-Type: application/json\r\nContent-Length: %s\r\nConnection: close\r\n\r\n%s' \
    "$port" "$token" "${#body}" "$body" >"/dev/tcp/127.0.0.1/$port"; } 2>/dev/null
  return 0
}

__wat_begin() { # $1 = command line as typed
  __wat_cmd=
  case $1 in '' | ' '* | $'\t'*) return 0 ;; esac
  __wat_cmd=${1:0:4096}
  __wat_cwd=$PWD
  __wat_now_ms
  __wat_start=$__wat_now
  # Lets `cmd 2>&1 | wat` know what was piped into it. Only set for wat lines.
  case $1 in
    *wat*) export WAT_PENDING_CMD=$__wat_cmd ;;
    *) [[ -z ${WAT_PENDING_CMD+x} ]] || unset WAT_PENDING_CMD ;;
  esac
}

__wat_preexec() { # DEBUG trap: act on the first command after a prompt only
  [[ -n ${__wat_armed-} ]] || return 0
  [[ -z ${COMP_LINE-} && -z ${READLINE_LINE+x} ]] || return 0
  __wat_armed=
  local h num text w
  h=$(HISTTIMEFORMAT='' builtin history 1)
  h=${h#"${h%%[![:space:]]*}"}
  num=${h%%[!0-9]*}
  text=${h#"$num"}
  text=${text#?}
  text=${text# }
  [[ -n $num ]] || return 0
  case $BASH_COMMAND in
    __wat_precmd* | __wat_arm*)
      # Already back at the prompt. Either nothing was typed, or the line never
      # hit the DEBUG trap (a bare `( subshell )`); the history number tells.
      [[ $num != "${__wat_histnum-}" ]] || return 0
      ;;
    *)
      if [[ $num == "${__wat_histnum-}" ]]; then
        # No new history entry: a space-prefixed (ignored) command, or an ignored
        # duplicate. Record only what is provably a repeat of the last entry.
        case ":${HISTCONTROL-}:" in
          *:ignoredups:* | *:ignoreboth:* | *:erasedups:*) ;;
          *) return 0 ;;
        esac
        w=${text%%[[:space:]]*}
        [[ $text == "$BASH_COMMAND" || $text == "$BASH_COMMAND"[[:space:]\;\&\|]* ]] ||
          builtin alias -- "$w" >/dev/null 2>&1 || return 0
      fi
      ;;
  esac
  __wat_histnum=$num
  __wat_begin "$text"
}

__wat_write() { # $1 = exit status
  local dir=${WAT_HOME:-$HOME/.wat} file dur cmd cwd tty=null pane=null n id
  file=$dir/history.jsonl
  if [[ ! -d $dir ]]; then
    command mkdir -p "$dir" 2>/dev/null || return 0
    command chmod 700 "$dir" 2>/dev/null
  fi
  __wat_now_ms
  dur=$((__wat_now - __wat_start))
  ((dur >= 0)) || dur=0
  id=h_${__wat_now}_$RANDOM
  __wat_json_escape "$__wat_cmd"; cmd=$REPLY
  __wat_json_escape "$__wat_cwd"; cwd=$REPLY
  if [[ -n ${__wat_tty-} ]]; then __wat_json_escape "$__wat_tty"; tty="\"$REPLY\""; fi
  if [[ -n ${TMUX_PANE-} ]]; then __wat_json_escape "$TMUX_PANE"; pane="\"$REPLY\""; fi
  { printf '{"id":"%s","cmd":"%s","cwd":"%s","exit":%d,"started":%s,"duration":%s,"tty":%s,"tmuxPane":%s}\n' \
    "$id" "$cmd" "$cwd" "$1" "$__wat_start" "$dur" "$tty" "$pane" >>"$file"; } 2>/dev/null
  # Trim to the last 200 lines, but only look every 100 writes and only cut past 400.
  if ((++__wat_writes >= 100)); then
    __wat_writes=0
    n=$(command wc -l <"$file" 2>/dev/null) || n=0
    if ((n > 400)); then
      command tail -n 200 "$file" >"$file.$$.tmp" 2>/dev/null && command mv -f "$file.$$.tmp" "$file" 2>/dev/null
    fi
  fi
  [[ $1 == 0 ]] || __wat_nudge "$dir" "$1" "$id" "$__wat_cmd"
}

__wat_precmd() {
  local __wat_exit=$?
  __wat_armed=
  if [[ -n ${__wat_cmd-} ]]; then
    __wat_write "$__wat_exit"
    __wat_cmd=
  fi
  return "$__wat_exit"
}

__wat_arm() {
  local __wat_exit=$?
  __wat_armed=1
  return "$__wat_exit"
}

# shellcheck disable=SC2128,SC2178
__wat_install() { # $1 = output of `trap -p DEBUG` (taken outside any function) -> __wat_trap, the DEBUG trap to set
  local t nl=$'\n'
  __wat_writes=99
  __wat_tty=$(command tty 2>/dev/null) || __wat_tty=
  export WAT_SHELL_HOOK=bash
  if [[ -n ${bash_preexec_imported-}${__bp_imported-} ]]; then
    # bash-preexec owns the DEBUG trap and PROMPT_COMMAND; use its arrays.
    preexec_functions+=(__wat_begin)
    precmd_functions=(__wat_precmd ${precmd_functions[@]+"${precmd_functions[@]}"})
    return 0
  fi
  t=$(HISTTIMEFORMAT='' builtin history 1)
  t=${t#"${t%%[![:space:]]*}"}
  __wat_histnum=${t%%[!0-9]*}
  if [[ -n ${1-} ]]; then
    eval "set -- $1" # -> trap -- '<existing command>' DEBUG
    __wat_trap="__wat_preexec \"\$_\"$nl$3"
  else
    # shellcheck disable=SC2016
    __wat_trap='__wat_preexec "$_"'
  fi
  # bash runs every element of an array PROMPT_COMMAND from 5.1 on; before that, only [0].
  if ((BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1))) &&
    [[ $(declare -p PROMPT_COMMAND 2>/dev/null) == "declare -a"* ]]; then
    PROMPT_COMMAND=(__wat_precmd ${PROMPT_COMMAND[@]+"${PROMPT_COMMAND[@]}"} __wat_arm)
  else
    PROMPT_COMMAND="__wat_precmd$nl${PROMPT_COMMAND:+$PROMPT_COMMAND$nl}__wat_arm"
  fi
}

if [[ $- == *i* && -z ${__wat_installed-} ]]; then
  __wat_installed=1
  __wat_trap=
  # bash 3 leaves the DEBUG trap out of $(...) unless functrace (-T) is on, and puts
  # a function's caller's DEBUG trap back when the function returns: so there the
  # trap is read with -T, and it is set here, outside any function.
  if ((BASH_VERSINFO[0] < 4)) && [[ $- != *T* ]]; then
    set -T
    __wat_trap=$(trap -p DEBUG)
    set +T
  else
    __wat_trap=$(trap -p DEBUG)
  fi
  __wat_install "$__wat_trap"
  # shellcheck disable=SC2064
  [[ -z $__wat_trap ]] || trap -- "$__wat_trap" DEBUG
  unset __wat_trap
fi
unset -f __wat_install
