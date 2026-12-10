# wat shell hook (fish) -- install with:  wat init fish | source
# Records each interactive command as one JSON line in $WAT_HOME/history.jsonl.
# Builtins only on the hot path; never runs node. A failed command also nudges
# the running wat app over 127.0.0.1 in the background (WAT_NUDGE=0 turns it off).

function __wat_json_escape --description 'JSON string body of $argv[1] -> $__wat_reply'
    set -l s $argv[1]
    if string match -qr '[\\\\"\x01-\x1f\x7f]' -- $s
        if string match -qr '\n' -- $s
            # Several lines: one pipeline of builtins escapes each line and joins them with a literal \n.
            set s (printf '%s' $s | string replace -a -- '\\' '\\\\' | string replace -a -- '"' '\\"' | string replace -a -- \t '\\t' | string replace -a -- \r '\\r' | string join -- '\\n')
        else
            # One line: only the replacements it needs (a command substitution costs more than a match).
            string match -qr '\\\\' -- $s; and set s (string replace -a -- '\\' '\\\\' $s)
            string match -q -- '*"*' $s; and set s (string replace -a -- '"' '\\"' $s)
            string match -qr '\t' -- $s; and set s (string replace -a -- \t '\\t' $s)
            string match -qr '\r' -- $s; and set s (string replace -a -- \r '\\r' $s)
        end
        if string match -qr '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]' -- $s
            for i in 1 2 3 4 5 6 7 8 11 12 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 127
                set -l x (printf '%02x' $i)
                set s (string replace -a -- (printf "\\x$x") "\\u00$x" $s)
            end
        end
    end
    set -g __wat_reply "$s"
end

function __wat_dir --description '$WAT_HOME or ~/.wat -> $__wat_reply'
    set -g __wat_reply $HOME/.wat
    set -q WAT_HOME[1]; and test -n "$WAT_HOME"; and set __wat_reply $WAT_HOME
end

function __wat_nudge --argument-names dir code id line --description 'tell the running app a command failed'
    test "$WAT_NUDGE" = 0; and return 0
    switch $code
        case 0 130 141 146 148
            return 0
    end
    # Exit 1 from a test or a search is an answer, not a failure.
    switch (string split -m1 -f1 ' ' -- $line)
        case grep egrep fgrep rg ag ack diff cmp test '[' false which type command pgrep pidof man
            test $code = 1; and return 0
        case wat
            return 0
    end
    string match -qr '\|&?\s*(noglob\s+)?wat(\s|$)' -- $line; and return 0
    test -n "$__wat_curl"; or return 0
    test -f $dir/runtime.json; or return 0
    read -l json <$dir/runtime.json 2>/dev/null
    string match -qr '"port":(?<port>[0-9]{1,5})[,}]' -- $json; or return 0
    string match -qr '"token":"(?<token>[A-Za-z0-9._~-]+)"' -- $json; or return 0
    # The token goes in on stdin, never on the command line (where `ps` would show it).
    printf 'header = "Authorization: Bearer %s"\n' $token | command curl -s -m 2 -o /dev/null -K - -H 'Content-Type: application/json' --data-binary "{\"id\":\"$id\",\"exit\":$code}" http://127.0.0.1:$port/nudge >/dev/null 2>&1 &
    disown >/dev/null 2>&1
    return 0
end

function __wat_record --argument-names code line --description 'append one history line'
    __wat_dir
    set -l dir $__wat_reply
    set -l file $dir/history.jsonl
    if not test -d $dir
        command mkdir -p $dir 2>/dev/null; or return 0
        command chmod 700 $dir 2>/dev/null
    end
    test -w $dir; or return 0
    set -l dur 0
    set -q CMD_DURATION[1]; and string match -qr '^[0-9]+$' -- $CMD_DURATION; and set dur $CMD_DURATION
    # Taken before the command ran (in preexec); date(1) only if that was not possible.
    set -l start $__wat_start
    test -n "$start"; or set start (command date +%s)000
    set -g __wat_start
    set -l id h_$start"_"(random 0 32767)
    string match -qr '^.{4097}' -- $line; and set line (string sub -l 4096 -- $line | string collect)
    __wat_json_escape $line
    set -l cmd $__wat_reply
    __wat_json_escape "$__wat_cwd"
    set -l cwd $__wat_reply
    set -l tty null
    set -l pane null
    if not set -q __wat_tty
        set -g __wat_tty (command tty 2>/dev/null; or echo)
    end
    if test -n "$__wat_tty"
        __wat_json_escape $__wat_tty
        set tty "\"$__wat_reply\""
    end
    if set -q TMUX_PANE[1]; and test -n "$TMUX_PANE"
        __wat_json_escape $TMUX_PANE
        set pane "\"$__wat_reply\""
    end
    printf '{"id":"%s","cmd":"%s","cwd":"%s","exit":%d,"started":%s,"duration":%s,"tty":%s,"tmuxPane":%s}\n' \
        $id $cmd $cwd $code $start $dur $tty $pane >>$file 2>/dev/null
    # Trim to the last 200 lines, but only look every 100 writes and only cut past 400.
    set -ga __wat_writes 1
    if set -q __wat_writes[100]
        set -g __wat_writes
        echo -n >$dir/.clock 2>/dev/null
        set -l n (command wc -l <$file 2>/dev/null; or echo 0)
        if test (string trim -- $n) -gt 400
            command tail -n 200 $file >$file.$fish_pid.tmp 2>/dev/null; and command mv -f $file.$fish_pid.tmp $file 2>/dev/null
        end
    end
    test $code = 0; or __wat_nudge $dir $code $id $line
    return 0
end

function __wat_begin --argument-names line --description 'before a command runs'
    set -g __wat_cwd $PWD
    # fish has no clock builtin: append a byte to a file and read its mtime back (two
    # builtins, second resolution, which is all `started` needs).
    set -g __wat_start
    __wat_dir
    if test -n "$__wat_clock"; and test -d $__wat_reply; and test -w $__wat_reply
        echo -n . >>$__wat_reply/.clock 2>/dev/null
        and set -g __wat_start (path mtime -- $__wat_reply/.clock)000
    end
    # Lets `cmd 2>&1 | wat` know what was piped into it. Only set for wat lines.
    if string match -q -- '*wat*' $line
        set -gx WAT_PENDING_CMD (string sub -l 4096 -- $line | string collect)
    else if set -q WAT_PENDING_CMD
        set -e WAT_PENDING_CMD
    end
end

function __wat_end --argument-names code line --description 'after a command ran'
    switch "$line"
        case '' ' *' \t'*' '*wat* init fish*| source*'
            # (the last: the line that loaded this hook, which zsh and bash never see either)
            return 0
    end
    # A plain `set` keeps the status of the command before it; it did not fail itself.
    if string match -qr '^\s*(builtin\s+)?set\s[^;|&()]*$' -- $line; and not string match -qr '\s(-q|--query)(\s|$)' -- $line
        set code 0
    end
    __wat_record $code $line
end

if status is-interactive; and not set -q __wat_installed
    set -g __wat_installed 1
    set -g __wat_writes (string split '' (string repeat -n 99 1))
    set -g __wat_cwd $PWD
    set -g __wat_start
    set -gx WAT_SHELL_HOOK fish
    set -g __wat_clock
    builtin -q path 2>/dev/null; and set __wat_clock 1
    set -g __wat_curl
    command -q curl; and set __wat_curl 1

    function __wat_preexec --on-event fish_preexec
        __wat_begin $argv[1]
    end

    function __wat_postexec --on-event fish_postexec
        __wat_end $status $argv[1]
    end
end
