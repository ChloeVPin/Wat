# wat shell hook (zsh) -- install with:  eval "$(wat init zsh)"
# Records each interactive command as one JSON line in $WAT_HOME/history.jsonl.
# Pure builtins on the hot path; never runs node.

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
  local dir=${WAT_HOME:-$HOME/.wat} file dur cmd cwd tty=null pane=null n
  file=$dir/history.jsonl
  cmd=$__wat_cmd
  typeset -g __wat_cmd=
  if [[ ! -d $dir ]]; then
    command mkdir -p $dir 2>/dev/null || return 0
    command chmod 700 $dir 2>/dev/null
  fi
  __wat_now_ms
  (( dur = __wat_now - __wat_start ))
  (( dur >= 0 )) || dur=0
  __wat_json_escape $cmd; cmd=$REPLY
  __wat_json_escape $__wat_cwd; cwd=$REPLY
  if [[ -n ${TTY-} ]]; then __wat_json_escape $TTY; tty="\"$REPLY\""; fi
  if [[ -n ${TMUX_PANE-} ]]; then __wat_json_escape $TMUX_PANE; pane="\"$REPLY\""; fi
  { printf '{"id":"h_%s_%s","cmd":"%s","cwd":"%s","exit":%d,"started":%s,"duration":%s,"tty":%s,"tmuxPane":%s}\n' \
      $__wat_now $RANDOM $cmd $cwd $__wat_exit $__wat_start $dur $tty $pane >>$file } 2>/dev/null
  # Trim to the last 200 lines, but only look every 100 writes and only cut past 400.
  if (( ++__wat_writes >= 100 )); then
    typeset -g __wat_writes=0
    n=$(command wc -l <$file 2>/dev/null) || n=0
    if (( n > 400 )); then
      command tail -n 200 $file >$file.$$.tmp 2>/dev/null && command mv -f $file.$$.tmp $file 2>/dev/null
    fi
  fi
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
