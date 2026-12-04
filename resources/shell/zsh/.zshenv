# PRSM: zsh reads its startup files from $ZDOTDIR, and PRSM sets ZDOTDIR to this folder.
# Each file here loads the user's file of the same name; after the last one (.zshrc, or .zlogin
# for login shells) ZDOTDIR points back to where it pointed before.
__prsm_zdotdir=$ZDOTDIR
__prsm_had_zdotdir=${PRSM_USER_ZDOTDIR+1}
__prsm_user_zdotdir=${PRSM_USER_ZDOTDIR:-$HOME}
builtin unset PRSM_USER_ZDOTDIR

# after the last startup file: ZDOTDIR as the user had it
__prsm_restore_zdotdir() {
  if [[ -n "$__prsm_had_zdotdir" || "$__prsm_user_zdotdir" != "$HOME" ]]; then
    export ZDOTDIR=$__prsm_user_zdotdir
  else
    builtin unset ZDOTDIR
  fi
  builtin unset __prsm_had_zdotdir
}

# If the user's .zshenv sets ZDOTDIR (e.g. to ~/.config/zsh), that folder applies from then on.
if [[ -f "$__prsm_user_zdotdir/.zshenv" && "$__prsm_user_zdotdir" != "$__prsm_zdotdir" ]]; then
  ZDOTDIR=$__prsm_user_zdotdir
  . "$__prsm_user_zdotdir/.zshenv"
  __prsm_user_zdotdir=$ZDOTDIR
  ZDOTDIR=$__prsm_zdotdir
fi
