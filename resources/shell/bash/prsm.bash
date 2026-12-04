# PRSM: startup file for bash (via --rcfile). Loads the usual startup files and reports to the
# window via OSC 7777 what happens in the shell; message format in src/main/shells.ts.
#
# The last command comes from the history (history 1), the input line on Enter from PS0 (bash 4.4
# and later; the bash 3.2 of macOS doesn't report it, then PRSM reads it from the screen).
# PROMPT_COMMAND gets one function at the front and one at the end: at the front so $? is still
# the command's status, at the end so the marker stays at the end of PS1 even when a prompt tool
# sets PS1 anew for every prompt.

# --rcfile replaces ~/.bashrc; as a login shell (macOS) the login files apply
if [ -n "$PRSM_SHELL_LOGIN" ]; then
  builtin unset PRSM_SHELL_LOGIN
  [ -r /etc/profile ] && . /etc/profile
  if [ -r ~/.bash_profile ]; then
    . ~/.bash_profile
  elif [ -r ~/.bash_login ]; then
    . ~/.bash_login
  elif [ -r ~/.profile ]; then
    . ~/.profile
  fi
else
  [ -r ~/.bashrc ] && . ~/.bashrc
fi

__prsm_osc() {
  builtin printf '\033]7777;%s;%s\007' "$1" "$(builtin printf '%s' "$2" | command base64 | command tr -d '\r\n')"
}

# Git Bash on Windows reports the Windows path (C:/…), not /c/…
__prsm_cwd() {
  if [ "$OSTYPE" = msys ] || [ "$OSTYPE" = cygwin ]; then
    builtin pwd -W 2>/dev/null || builtin printf '%s' "$PWD"
  else
    builtin printf '%s' "$PWD"
  fi
}

# Content from last time, dimmed above the first prompt. Printed right after the startup files and
# not from the first PROMPT_COMMAND (as zsh does): there, under ConPTY (Git Bash on Windows), the
# first Enter after a resize sometimes got lost.
__prsm_restore() {
  if [ -n "${PRSM_RESTORE_FILE:-}" ]; then
    if [ -r "$PRSM_RESTORE_FILE" ]; then
      builtin printf '\033[90m%s\033[0m\n' "$(command cat -- "$PRSM_RESTORE_FILE")"
      command rm -f -- "$PRSM_RESTORE_FILE"
    fi
    builtin unset PRSM_RESTORE_FILE
  fi
}

__prsm_restore
__prsm_first=1
__prsm_hist=
__prsm_input='\[\033]7777;input;\007\]'

# number and text of the last history entry
__prsm_last() {
  local h re='^ *([0-9]+)\*? +(.*)$'
  h=$(HISTTIMEFORMAT= builtin history 1)
  if [[ $h =~ $re ]]; then
    __prsm_num=${BASH_REMATCH[1]}
    __prsm_line=${BASH_REMATCH[2]}
  else
    __prsm_num=
    __prsm_line=
  fi
}

__prsm_precmd() {
  local s=$?
  __prsm_last
  if [ -n "$__prsm_first" ]; then
    __prsm_first=
  elif [ -n "$__prsm_num" ] && [ "$__prsm_num" != "$__prsm_hist" ]; then
    if [ "$s" = 0 ]; then
      __prsm_osc cmd "1"$'\n'"$__prsm_line"
    else
      __prsm_osc cmd "0"$'\n'"$__prsm_line"
    fi
  fi
  __prsm_hist=$__prsm_num
  __prsm_osc prompt "$(__prsm_cwd)"
  return $s
}

__prsm_postcmd() {
  local s=$?
  case "$PS1" in
    *"$__prsm_input") ;;
    *) PS1="$PS1$__prsm_input" ;;
  esac
  return $s
}

# runs in PS0, i.e. in a subshell: only prints the message
__prsm_run() {
  __prsm_last
  if [ -n "$__prsm_num" ] && [ "$__prsm_num" != "$__prsm_hist" ]; then
    __prsm_osc run "$__prsm_line"
  fi
}

if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
  PROMPT_COMMAND=(__prsm_precmd "${PROMPT_COMMAND[@]}" __prsm_postcmd)
else
  PROMPT_COMMAND=$'__prsm_precmd\n'"${PROMPT_COMMAND:-}"$'\n__prsm_postcmd'
fi
if (( BASH_VERSINFO[0] > 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 4) )); then
  PS0="${PS0:-}"'$(__prsm_run)'
fi
