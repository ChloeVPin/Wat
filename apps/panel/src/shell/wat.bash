# wat's terminal: shell integration for bash. wat starts bash with this as its --rcfile, in
# wat's own terminal only. It first reads your own startup files as bash would have, then adds
# invisible marks around each command so wat knows, without reading the screen, where a command
# starts, what it was, where it ran and how it ended:
#   OSC 133 ; A   a prompt starts          OSC 133 ; B   the prompt ended, typing starts
#   OSC 133 ; C   the command starts       OSC 133 ; D ; <exit>   it ended
#   OSC 7         the working directory
# Each mark carries an id only this shell knows (it is taken out of the environment here), so
# nothing a program prints can pass for one. It also makes `wat` in this terminal the app's own.
# Nothing in your files is changed.

if [[ -n ${WAT_TERMINAL_LOGIN-} ]]; then
  # a login shell's files: /etc/profile, then the first of these that exists
  unset WAT_TERMINAL_LOGIN
  [[ -r /etc/profile ]] && . /etc/profile
  if [[ -r ~/.bash_profile ]]; then . ~/.bash_profile
  elif [[ -r ~/.bash_login ]]; then . ~/.bash_login
  elif [[ -r ~/.profile ]]; then . ~/.profile
  fi
else
  [[ -r ~/.bashrc ]] && . ~/.bashrc
fi

if [[ $- == *i* && -z ${__wat_term-} && -n ${WAT_TERMINAL_NONCE-} ]]; then
  __wat_term=$WAT_TERMINAL_NONCE
  __wat_term_cli=${WAT_TERMINAL_CLI-}
  __wat_term_ran=
  __wat_term_next=
  __wat_term_seen=
  unset WAT_TERMINAL_NONCE
  __wat_term_mark='\[\e]133;B;aid='$__wat_term'\a\]'

  if [[ -n $__wat_term_cli ]]; then
    # (`function name`, so an alias called wat is not expanded here)
    function wat { "$__wat_term_cli" "$@"; }
  fi

  __wat_term_encode() { # $1 -> REPLY, percent-encoded where a mark needs it
    local s=$1 i c h
    s=${s//%/%25}
    s=${s//;/%3B}
    if [[ $s == *[[:cntrl:]]* ]]; then
      for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 127; do
        printf -v h '%02X' "$i"
        # shellcheck disable=SC2059
        printf -v c "\\x$h"
        s=${s//"$c"/%$h}
      done
    fi
    REPLY=$s
  }

  # The command line bash is about to run: the newest history entry, when this line made one
  # (a line starting with a space, or a repeat, may be left out of the history: then wat reads
  # the line from what was echoed instead).
  __wat_term_line() { # -> REPLY (empty when the history has no entry for this line)
    local h num
    REPLY=
    h=$(HISTTIMEFORMAT='' builtin history 1 2>/dev/null)
    h=${h#"${h%%[![:space:]]*}"}
    num=${h%%[!0-9]*}
    [[ -n $num ]] || return 0
    if [[ -n $__wat_term_next ]]; then
      [[ $num == "$__wat_term_next" ]] || return 0
    else
      [[ $num != "$__wat_term_seen" ]] || return 0
    fi
    h=${h#"$num"}
    h=${h#?}
    REPLY=${h# }
  }

  __wat_term_start() { # prints the mark for a command starting
    local REPLY
    __wat_term_line
    if [[ -n $REPLY ]]; then
      __wat_term_encode "${REPLY:0:4096}"
      printf '\e]133;C;cmdline_url=%s;aid=%s\a' "$REPLY" "$__wat_term"
    else
      printf '\e]133;C;aid=%s\a' "$__wat_term"
    fi
  }

  __wat_term_precmd() {
    local __wat_term_status=$? REPLY
    __wat_term_armed=
    if [[ -n $__wat_term_ran ]]; then
      __wat_term_ran=
      printf '\e]133;D;%s;aid=%s\a' "$__wat_term_status" "$__wat_term"
    fi
    __wat_term_encode "$PWD"
    printf '\e]7;file://%s%s\a\e]133;A;aid=%s\a' "${HOSTNAME-}" "$REPLY" "$__wat_term"
    [[ $PS1 == *"$__wat_term_mark"* ]] || PS1=$PS1$__wat_term_mark
    if [[ -n $__wat_term_ps0 ]]; then
      [[ ${PS0-} == *__wat_term_start* ]] || PS0=$__wat_term_ps0${PS0-}
      # the history number the next line will get
      __wat_term_next=$HISTCMD
    else
      # (no way to ask for the next number here: remember the newest one instead)
      __wat_term_seen=$(HISTTIMEFORMAT='' builtin history 1 2>/dev/null)
      __wat_term_seen=${__wat_term_seen#"${__wat_term_seen%%[![:space:]]*}"}
      __wat_term_seen=${__wat_term_seen%%[!0-9]*}
    fi
    return "$__wat_term_status"
  }

  if ((BASH_VERSINFO[0] > 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 4))); then
    # PS0 is shown after a line is read and before it runs. The first part sets a flag in this
    # shell (and expands to nothing); the second prints the mark.
    __wat_term_ps0='${__wat_term:$((__wat_term_ran=1)):0}$(__wat_term_start)'
  else
    # Older bash (macOS's /bin/bash 3.2) has no PS0: a DEBUG trap sees the first command after
    # each prompt. Left alone if something else already owns that trap; wat then reads the
    # command from what was echoed.
    __wat_term_ps0=
    __wat_term_armed=
    __wat_term_arm() { __wat_term_armed=1; }
    __wat_term_debug() {
      [[ -n $__wat_term_armed && -z ${COMP_LINE-} ]] || return 0
      case $BASH_COMMAND in __wat_term_* | __wat_precmd* | __wat_arm*) return 0 ;; esac
      __wat_term_armed=
      __wat_term_ran=1
      __wat_term_start
    }
    if [[ -z $(trap -p DEBUG) ]]; then
      trap '__wat_term_debug' DEBUG
    fi
  fi

  # First among the prompt commands, so $? is still the command's.
  if [[ $(declare -p PROMPT_COMMAND 2>/dev/null) == 'declare -a'* ]]; then
    PROMPT_COMMAND=(__wat_term_precmd "${PROMPT_COMMAND[@]}")
    [[ -n $__wat_term_ps0 ]] || PROMPT_COMMAND+=(__wat_term_arm)
  else
    PROMPT_COMMAND="__wat_term_precmd${PROMPT_COMMAND:+; $PROMPT_COMMAND}"
    [[ -n $__wat_term_ps0 ]] || PROMPT_COMMAND="$PROMPT_COMMAND; __wat_term_arm"
  fi
fi
