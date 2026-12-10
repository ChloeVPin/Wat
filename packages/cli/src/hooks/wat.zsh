# wat shell hook (zsh) -- install with:  eval "$(wat init zsh)"
# Records each interactive command as one JSON line in $WAT_HOME/history.jsonl.
# Pure builtins on the hot path; never runs node. A failed command also nudges the
# running wat app over 127.0.0.1 (builtin ztcp, no fork); WAT_NUDGE=0 turns it off.

zmodload zsh/datetime 2>/dev/null

__wat_json_escape() { # $1 -> REPLY (JSON string body, without the quotes)
  emulate -L zsh
  local s=$1 i
  s=${s//\\/\\\\}
  s=${s//\"/\\\"}
  s=${s//$'\n'/\\n}
  s=${s//$'\t'/\\t}
  s=${s//$'\r'/\\r}
  if [[ $s == *[[:cntrl:]]* ]]; then
    for i in {1..8} 11 12 {14..31} 127; do
      s=${s//${(#)i}/\\u${(l:4::0:)$(([##16]i))}}
    done
  fi
  REPLY=$s
}

__wat_now_ms() { # -> __wat_now (epoch milliseconds)
  emulate -L zsh
  if [[ -n ${EPOCHREALTIME-} ]]; then
    typeset -g __wat_now=${${EPOCHREALTIME/[.,]/}[1,13]}
  else
    typeset -g __wat_now=$(command date +%s)000
  fi
}

__wat_nudge() { # $1 = WAT_HOME, $2 = exit status, $3 = history id, $4 = command line
  emulate -L zsh
  [[ ${WAT_NUDGE-} != 0 ]] || return 0
  case $2 in (0|130|141|146|148) return 0 ;; esac
  # Exit 1 from a test or a search is an answer, not a failure.
  case ${4%%[[:space:]]*} in
    (grep|egrep|fgrep|rg|ag|ack|diff|cmp|test|'['|'[['|false|which|type|command|pgrep|pidof|man) (( $2 != 1 )) || return 0 ;;
    (wat|noglob) return 0 ;;
  esac
  local rt=$1/runtime.json json port token body fd REPLY match mbegin mend MATCH MBEGIN MEND
  [[ ! $4 =~ '\|&?[[:space:]]*wat([[:space:]]|$)' ]] || return 0
  [[ -f $rt ]] || return 0
  { json=$(<$rt) } 2>/dev/null
  [[ $json =~ '"port":([0-9]{1,5})[,}]' ]] || return 0
  port=$match[1]
  [[ $json =~ '"token":"([A-Za-z0-9._~-]+)"' ]] || return 0
  token=$match[1]
  zmodload zsh/net/tcp 2>/dev/null || return 0
  ztcp 127.0.0.1 $port 2>/dev/null || return 0
  fd=$REPLY
  body="{\"id\":\"$3\",\"exit\":$2}"
  print -rn -u $fd -- "POST /nudge HTTP/1.1"$'\r\n'"Host: 127.0.0.1:$port"$'\r\n'"Authorization: Bearer $token"$'\r\n'"Content-Type: application/json"$'\r\n'"Content-Length: ${#body}"$'\r\n'"Connection: close"$'\r\n\r\n'"$body" 2>/dev/null
  ztcp -c $fd 2>/dev/null
  return 0
}

__wat_preexec() { # $1 = command line as typed
  emulate -L zsh
  typeset -g __wat_cmd= __wat_cwd __wat_start
  case $1 in ('' | ' '* | $'\t'*) return 0 ;; esac
  __wat_cmd=${1[1,4096]}
  __wat_cwd=$PWD
  __wat_now_ms
  __wat_start=$__wat_now
  # Lets `cmd 2>&1 | wat` know what was piped into it. Only set for wat lines.
  case $1 in
    (*wat*) export WAT_PENDING_CMD=$__wat_cmd ;;
    (*) (( ${+WAT_PENDING_CMD} )) && unset WAT_PENDING_CMD ;;
  esac
  return 0
}

__wat_precmd() {
  local __wat_exit=$?
  emulate -L zsh
  [[ -n ${__wat_cmd-} ]] || return 0
  local dir=${WAT_HOME:-$HOME/.wat} file dur cmd line cwd tty=null pane=null n id
  file=$dir/history.jsonl
  line=$__wat_cmd
  typeset -g __wat_cmd=
  if [[ ! -d $dir ]]; then
    command mkdir -p $dir 2>/dev/null || return 0
    command chmod 700 $dir 2>/dev/null
  fi
  __wat_now_ms
  (( dur = __wat_now - __wat_start ))
  (( dur >= 0 )) || dur=0
  id=h_${__wat_now}_$RANDOM
  __wat_json_escape $line; cmd=$REPLY
  __wat_json_escape $__wat_cwd; cwd=$REPLY
  if [[ -n ${TTY-} ]]; then __wat_json_escape $TTY; tty="\"$REPLY\""; fi
  if [[ -n ${TMUX_PANE-} ]]; then __wat_json_escape $TMUX_PANE; pane="\"$REPLY\""; fi
  { printf '{"id":"%s","cmd":"%s","cwd":"%s","exit":%d,"started":%s,"duration":%s,"tty":%s,"tmuxPane":%s}\n' \
      $id $cmd $cwd $__wat_exit $__wat_start $dur $tty $pane >>$file } 2>/dev/null
  # Trim to the last 200 lines, but only look every 100 writes and only cut past 400.
  if (( ++__wat_writes >= 100 )); then
    typeset -g __wat_writes=0
    n=$(command wc -l <$file 2>/dev/null) || n=0
    if (( n > 400 )); then
      command tail -n 200 $file >$file.$$.tmp 2>/dev/null && command mv -f $file.$$.tmp $file 2>/dev/null
    fi
  fi
  (( __wat_exit == 0 )) || __wat_nudge $dir $__wat_exit $id $line
  return 0
}

if [[ -o interactive && -z ${__wat_installed-} ]]; then
  typeset -g __wat_installed=1 __wat_writes=99
  export WAT_SHELL_HOOK=zsh
  autoload -Uz add-zsh-hook
  add-zsh-hook preexec __wat_preexec
  add-zsh-hook precmd __wat_precmd
  # Run first so later precmd hooks cannot disturb $?.
  precmd_functions=(__wat_precmd ${precmd_functions:#__wat_precmd})
  # Let `wat why did this fail?` through without zsh trying to glob the `?`.
  (( ${+aliases[wat]} )) || alias wat='noglob wat'
fi
