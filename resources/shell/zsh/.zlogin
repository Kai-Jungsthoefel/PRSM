# PRSM: loads the user's .zlogin and then restores ZDOTDIR (see .zshenv)
if [[ -f "$__prsm_user_zdotdir/.zlogin" && "$__prsm_user_zdotdir" != "$__prsm_zdotdir" ]]; then
  ZDOTDIR=$__prsm_user_zdotdir
  . "$__prsm_user_zdotdir/.zlogin"
  ZDOTDIR=$__prsm_zdotdir
fi
if [[ -o login ]]; then
  __prsm_restore_zdotdir
fi
