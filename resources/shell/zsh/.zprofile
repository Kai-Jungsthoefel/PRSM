# PRSM: loads the user's .zprofile (see .zshenv in this folder)
if [[ -f "$__prsm_user_zdotdir/.zprofile" && "$__prsm_user_zdotdir" != "$__prsm_zdotdir" ]]; then
  ZDOTDIR=$__prsm_user_zdotdir
  . "$__prsm_user_zdotdir/.zprofile"
  ZDOTDIR=$__prsm_zdotdir
fi
