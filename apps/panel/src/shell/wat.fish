# wat's terminal: shell integration for fish. wat starts fish with `--init-command "source
# <this file>"`, in wat's own terminal only, after your own config.fish has run. It adds
# invisible marks around each command so wat knows, without reading the screen, where a command
# starts, what it was, where it ran and how it ended:
#   OSC 133 ; A   a prompt starts          OSC 133 ; B   the prompt ended, typing starts
#   OSC 133 ; C   the command starts       OSC 133 ; D ; <exit>   it ended
#   OSC 7         the working directory
# Each mark carries an id only this shell knows (it is taken out of the environment here), so
# nothing a program prints can pass for one. It also makes `wat` in this terminal the app's own.
# Nothing in your files is changed.

if status is-interactive; and not set -q __wat_term; and set -q WAT_TERMINAL_NONCE
    set -g __wat_term $WAT_TERMINAL_NONCE
    set -e WAT_TERMINAL_NONCE
    set -g __wat_term_ran ""

    if set -q WAT_TERMINAL_CLI; and test -n "$WAT_TERMINAL_CLI"
        set -g __wat_term_cli $WAT_TERMINAL_CLI
        function wat --description "wat, in wat's own terminal"
            command $__wat_term_cli $argv
        end
    end

    function __wat_term_preexec --on-event fish_preexec
        set -g __wat_term_ran 1
        printf '\e]133;C;cmdline_url=%s;aid=%s\a' (string escape --style=url -- (string sub -l 4096 -- "$argv[1]") | string join '%0A') $__wat_term
    end

    function __wat_term_postexec --on-event fish_postexec
        set -l last $status
        if test -n "$__wat_term_ran"
            set -g __wat_term_ran ""
            printf '\e]133;D;%s;aid=%s\a' $last $__wat_term
        end
    end

    function __wat_term_prompt --on-event fish_prompt
        printf '\e]7;file://%s%s\a\e]133;A;aid=%s\a' (string escape --style=url -- "$hostname") (string escape --style=url -- "$PWD") $__wat_term
    end

    # The prompt's end: your own fish_prompt, then the mark.
    if not functions -q __wat_term_user_prompt
        if functions -q fish_prompt
            functions -c fish_prompt __wat_term_user_prompt
        else
            function __wat_term_user_prompt
                printf '%s> ' (prompt_pwd)
            end
        end
        function fish_prompt
            __wat_term_user_prompt
            printf '\e]133;B;aid=%s\a' $__wat_term
        end
    end
end
