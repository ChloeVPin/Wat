# wat's terminal starts zsh with ZDOTDIR pointing here, so this file is read first. It hands
# ZDOTDIR straight back, reads your own .zshenv as zsh would have, and loads wat's marks
# (../wat.zsh). Your .zprofile, .zshrc and .zlogin are then read by zsh itself, from where
# they always are. Nothing in your files is changed.
if [[ -n ${WAT_TERMINAL_ZDOTDIR+x} ]]; then
  export ZDOTDIR=$WAT_TERMINAL_ZDOTDIR
  unset WAT_TERMINAL_ZDOTDIR
else
  unset ZDOTDIR
fi
if [[ -f ${ZDOTDIR:-$HOME}/.zshenv ]]; then
  builtin source "${ZDOTDIR:-$HOME}/.zshenv"
fi
if [[ -o interactive && -n ${WAT_TERMINAL_SHELL_DIR-} && -r $WAT_TERMINAL_SHELL_DIR/wat.zsh ]]; then
  builtin source "$WAT_TERMINAL_SHELL_DIR/wat.zsh"
fi
