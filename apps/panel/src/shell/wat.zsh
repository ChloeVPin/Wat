# wat's terminal: shell integration for zsh. Loaded by zsh/.zshenv, in wat's own terminal only.
#
# Prints invisible marks around each command so wat knows, without reading the screen, where a
# command starts, what it was, where it ran and how it ended:
#   OSC 133 ; A   a prompt starts          OSC 133 ; B   the prompt ended, typing starts
#   OSC 133 ; C   the command starts       OSC 133 ; D ; <exit>   it ended
#   OSC 7         the working directory
# Each mark carries an id only this shell knows (it is taken out of the environment here), so
# nothing a program prints can pass for one. It also makes `wat` in this terminal the app's own.
# Builtins only; nothing here forks.

if [[ -o interactive && -z ${__wat_term-} && -n ${WAT_TERMINAL_NONCE-} ]]; then
  typeset -g __wat_term=$WAT_TERMINAL_NONCE __wat_term_cli=${WAT_TERMINAL_CLI-} __wat_term_ran= __wat_term_mark
  unset WAT_TERMINAL_NONCE
  __wat_term_mark="%{"$'\e]133;B;aid='"$__wat_term"$'\a'"%}"

  if [[ -n $__wat_term_cli ]]; then
    # (`function name`, so an alias called wat is not expanded here)
    function wat { "$__wat_term_cli" "$@" }
    # Let `wat why did this fail?` through without zsh trying to glob the `?`.
    (( ${+aliases[wat]} )) || alias wat='noglob wat'
  fi

  __wat_term_encode() { # $1 -> REPLY, percent-encoded where a mark needs it
    emulate -L zsh
    local s=$1 i
    s=${s//\%/%25}
    s=${s//;/%3B}
    if [[ $s == *[[:cntrl:]]* ]]; then
      for i in {1..31} 127; do
        s=${s//${(#)i}/%${(l:2::0:)$(([##16]i))}}
      done
    fi
    REPLY=$s
  }

  __wat_term_preexec() { # $1 = the command line as typed
    emulate -L zsh
    local REPLY
    __wat_term_encode "${1[1,4096]}"
    typeset -g __wat_term_ran=1
    builtin print -rn -- $'\e]133;C;cmdline_url='"$REPLY;aid=$__wat_term"$'\a'
  }

  __wat_term_precmd() { # $1 = the exit status, when called by hand
    local __wat_term_status=${1-$?}
    emulate -L zsh
    local REPLY
    if [[ -n $__wat_term_ran ]]; then
      typeset -g __wat_term_ran=
      builtin print -rn -- $'\e]133;D;'"$__wat_term_status;aid=$__wat_term"$'\a'
    fi
    __wat_term_encode "$PWD"
    builtin print -rn -- $'\e]7;file://'"${HOST-}$REPLY"$'\a\e]133;A;aid='"$__wat_term"$'\a'
    return $__wat_term_status
  }

  # The prompt's end. Themes set PS1 in their own precmd, so this runs after them, every time.
  __wat_term_ps1() {
    [[ $PS1 == *"$__wat_term_mark"* ]] || PS1+=$__wat_term_mark
  }

  # Installed at the first prompt, once your startup files have run: first among the precmd
  # hooks (so $? is still the command's), and the prompt's end last.
  __wat_term_first() {
    local __wat_term_status=$?
    precmd_functions=(__wat_term_precmd ${precmd_functions:#__wat_term_(first|precmd|ps1)} __wat_term_ps1)
    preexec_functions=(${preexec_functions:#__wat_term_preexec} __wat_term_preexec)
    __wat_term_precmd $__wat_term_status
    __wat_term_ps1
    return $__wat_term_status
  }
  typeset -ga precmd_functions preexec_functions
  precmd_functions+=(__wat_term_first)
fi
