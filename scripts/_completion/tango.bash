#!/usr/bin/env bash
# Tab-completion for the `tango` umbrella + every `tango-*` CLI.
#
# Source from your shell rc:
#     source /path/to/tango-ui/scripts/_completion/tango.bash
#
# Or wire it once per machine:
#     sudo install -m 644 tango.bash /etc/bash_completion.d/tango
#
# What it does:
#   - On the first word after `tango`, complete with the list of
#     subcommands (`mail`, `calendar`, ...).
#   - On subsequent words, complete with the subcommand's first-token
#     subcommands (`list`, `show`, ...) which we cache by parsing the
#     tool's own --help output. Updates lazily; refresh by running
#     `_tango_refresh_cache`.
#   - Same completion works for the individual `tango-foo` scripts.

_tango_scripts_dir() {
    # Resolve the scripts/ dir from the script that sources us. We assume
    # the user sourced the file directly out of scripts/_completion/.
    local self="${BASH_SOURCE[0]}"
    while [ -L "$self" ]; do self=$(readlink "$self"); done
    cd "$(dirname "$self")/.." && pwd
}

declare -A _TANGO_SUBS_CACHE=()

_tango_refresh_cache() {
    local dir="$(_tango_scripts_dir)"
    _TANGO_SUBS_CACHE=()
    # Prefer the project venv's Python so deps (bcrypt, sqlalchemy, ...)
    # resolve. Falls back to system `python3` for container installs.
    local py="$dir/../venv/bin/python"
    [ -x "$py" ] || py="$(command -v python3)"
    local f
    for f in "$dir"/tango-*; do
        [ -x "$f" ] || continue
        case "$f" in *.bak|*.pyc|*.pre-*) continue ;; esac
        local name="$(basename "$f")"
        local sub="${name#tango-}"
        local help_out
        help_out=$("$py" "$f" --help 2>/dev/null) || continue
        local commands
        commands=$(echo "$help_out" | grep -oE '\{[a-z0-9_,-]+\}' | head -1 \
            | tr -d '{}' | tr ',' ' ')
        _TANGO_SUBS_CACHE[$sub]="$commands"
    done
}

_tango_complete() {
    [ ${#_TANGO_SUBS_CACHE[@]} -eq 0 ] && _tango_refresh_cache

    local cur="${COMP_WORDS[COMP_CWORD]}"
    local cmd="${COMP_WORDS[0]}"

    # `tango <tab>` → list every subcommand
    if [ "$cmd" = "tango" ]; then
        if [ "$COMP_CWORD" -eq 1 ]; then
            local subs="${!_TANGO_SUBS_CACHE[@]} help"
            COMPREPLY=($(compgen -W "$subs" -- "$cur"))
            return 0
        fi
        # `tango foo <tab>` — complete with foo's own subcommands
        local sub="${COMP_WORDS[1]}"
        # `tango help <tab>` lists every subcommand
        if [ "$sub" = "help" ] && [ "$COMP_CWORD" -eq 2 ]; then
            COMPREPLY=($(compgen -W "${!_TANGO_SUBS_CACHE[*]}" -- "$cur"))
            return 0
        fi
        if [ "$COMP_CWORD" -eq 2 ]; then
            COMPREPLY=($(compgen -W "${_TANGO_SUBS_CACHE[$sub]}" -- "$cur"))
            return 0
        fi
        return 0
    fi

    # Direct `tango-foo <tab>` (no umbrella)
    local sub="${cmd#tango-}"
    if [ "$COMP_CWORD" -eq 1 ]; then
        COMPREPLY=($(compgen -W "${_TANGO_SUBS_CACHE[$sub]}" -- "$cur"))
        return 0
    fi
}

# Register the completion for every tango-* script + the umbrella.
complete -F _tango_complete tango
for f in "$(_tango_scripts_dir)"/tango-*; do
    [ -x "$f" ] || continue
    case "$f" in *.bak|*.pyc|*.pre-*) continue ;; esac
    complete -F _tango_complete "$(basename "$f")"
done
