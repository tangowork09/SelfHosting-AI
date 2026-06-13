#compdef tango tango-backup tango-calendar tango-contacts tango-cookbook tango-docs tango-gallery tango-mail tango-mcp tango-memory tango-notes tango-personal tango-preset tango-research tango-sessions tango-signature tango-skills tango-tasks tango-theme tango-webhook
# Zsh tab-completion for the tango umbrella + sub-CLIs.
#
# Drop in any directory on $fpath, e.g.:
#     fpath=(/path/to/tango-ui/scripts/_completion $fpath)
#     autoload -U compinit; compinit
#
# Then `tango <tab>` completes subcommands; `tango mail <tab>`
# completes mail subcommands; `tango-mail <tab>` works the same.

_tango_scripts_dir() {
    local self="${(%):-%x}"
    while [[ -L "$self" ]]; do self="$(readlink "$self")"; done
    cd "${self:h}/.." && pwd
}

typeset -gA _tango_subs

_tango_refresh() {
    _tango_subs=()
    local dir="$(_tango_scripts_dir)"
    local py="$dir/../venv/bin/python"
    [[ -x "$py" ]] || py="$(command -v python3)"
    local f sub help_out commands
    for f in "$dir"/tango-*; do
        [[ -x "$f" ]] || continue
        case "$f" in
            *.bak|*.pyc|*.pre-*) continue ;;
        esac
        sub="${${f:t}#tango-}"
        help_out=$("$py" "$f" --help 2>/dev/null) || continue
        commands=$(echo "$help_out" | grep -oE '\{[a-z0-9_,-]+\}' | head -1 \
            | tr -d '{}' | tr ',' ' ')
        _tango_subs[$sub]="$commands"
    done
}

_tango() {
    [[ ${#_tango_subs} -eq 0 ]] && _tango_refresh

    local cmd="${words[1]}"

    if [[ "$cmd" == "tango" ]]; then
        if (( CURRENT == 2 )); then
            local -a subs=(${(k)_tango_subs} help)
            _describe 'subcommand' subs
            return
        fi
        local sub="${words[2]}"
        if [[ "$sub" == "help" ]] && (( CURRENT == 3 )); then
            local -a subs=(${(k)_tango_subs})
            _describe 'subcommand' subs
            return
        fi
        if (( CURRENT == 3 )); then
            local -a sc=(${(s/ /)_tango_subs[$sub]})
            _describe 'command' sc
            return
        fi
        return
    fi

    # tango-foo <tab>
    local sub="${cmd#tango-}"
    if (( CURRENT == 2 )); then
        local -a sc=(${(s/ /)_tango_subs[$sub]})
        _describe 'command' sc
        return
    fi
}

_tango "$@"
