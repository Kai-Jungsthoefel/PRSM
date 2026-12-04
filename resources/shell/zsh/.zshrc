# PRSM: loads the user's .zshrc and then reports to the window via OSC 7777 what happens in the
# shell; message format in src/main/shells.ts. preexec reports the command and the input line,
# precmd the folder.

# /etc/zshrc (macOS) puts the history into ${ZDOTDIR:-$HOME}, here that would be PRSM's folder
if [[ "${HISTFILE:-}" == "$__prsm_zdotdir/.zsh_history" ]]; then
  HISTFILE=$__prsm_user_zdotdir/.zsh_history
fi

if [[ -f "$__prsm_user_zdotdir/.zshrc" && "$__prsm_user_zdotdir" != "$__prsm_zdotdir" ]]; then
  ZDOTDIR=$__prsm_user_zdotdir
  . "$__prsm_user_zdotdir/.zshrc"
  ZDOTDIR=$__prsm_zdotdir
fi

__prsm_osc() {
  builtin printf '\033]7777;%s;%s\007' "$1" "$(builtin printf '%s' "$2" | command base64 | command tr -d '\r\n')"
}

__prsm_cwd() {
  builtin printf '%s' "$PWD"
}

# Content from last time, dimmed above the first prompt. Only there and not while loading:
# Powerlevel10k ("instant prompt") swallows what the startup files print.
__prsm_restore() {
  if [[ -n "${PRSM_RESTORE_FILE:-}" ]]; then
    if [[ -r "$PRSM_RESTORE_FILE" ]]; then
      builtin printf '\033[90m%s\033[0m\n' "$(command cat -- "$PRSM_RESTORE_FILE")"
      command rm -f -- "$PRSM_RESTORE_FILE"
    fi
    builtin unset PRSM_RESTORE_FILE
  fi
}

builtin autoload -Uz add-zsh-hook
__prsm_first=1
__prsm_cmd=
__prsm_ps1=
__prsm_mark="%{"$'\033]7777;input;\007'"%}"

__prsm_precmd() {
  local s=$?
  if [[ -n "$__prsm_first" ]]; then
    __prsm_first=
    __prsm_restore
  fi
  if [[ -n "$__prsm_cmd" ]]; then
    if (( s == 0 )); then
      __prsm_osc cmd "1"$'\n'"$__prsm_cmd"
    else
      __prsm_osc cmd "0"$'\n'"$__prsm_cmd"
    fi
    __prsm_cmd=
  fi
  __prsm_osc prompt "$(__prsm_cwd)"
  # marker at the end of the prompt; preexec removes it again. Without a command (empty Enter,
  # Ctrl+C) preexec doesn't run, then it is still there and must not go in twice.
  PS1=${PS1%"$__prsm_mark"}
  __prsm_ps1=$PS1
  PS1="$PS1$__prsm_mark"
  return $s
}

__prsm_preexec() {
  PS1=$__prsm_ps1
  __prsm_cmd=$1
  __prsm_osc run "$1"
}

# hooked in last: runs after the hooks of prompt themes and sees their finished PS1
add-zsh-hook precmd __prsm_precmd
add-zsh-hook preexec __prsm_preexec

if [[ ! -o login ]]; then
  __prsm_restore_zdotdir
fi
