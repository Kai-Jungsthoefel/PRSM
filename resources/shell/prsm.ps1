# PRSM: runs when every PowerShell starts (-EncodedCommand, after the user's profile).
# Reports to the window via OSC 7777 what happens in the shell; format in src/main/shells.ts.
if ($env:PRSM_RESTORE_FILE) {
  $__ckRestore = $env:PRSM_RESTORE_FILE
  Remove-Item Env:\PRSM_RESTORE_FILE
  if (Test-Path -LiteralPath $__ckRestore) {
    Write-Host ([IO.File]::ReadAllText($__ckRestore)) -ForegroundColor DarkGray
    Remove-Item -LiteralPath $__ckRestore -Force -ErrorAction SilentlyContinue
  }
  Remove-Variable __ckRestore
}
$global:__ckLastId = -1
$global:__ckFirst = $true
function global:__ckOsc([string]$kind, [string]$text) {
  "$([char]27)]7777;$kind;" + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($text)) + [char]7
}
function global:__ckWrapReadLine {
  if ($global:__ckOrigReadLine -or -not (Test-Path Function:\PSConsoleHostReadLine)) { return }
  $global:__ckOrigReadLine = $function:PSConsoleHostReadLine
  function global:PSConsoleHostReadLine {
    $line = & $global:__ckOrigReadLine
    [Console]::Write((__ckOsc 'run' $line))
    $line
  }
}
if (Test-Path Function:\prompt) { $global:__ckOrigPrompt = $function:prompt }
function global:prompt {
  $ok = $?
  # PSReadLine is loaded by the first prompt at the latest
  __ckWrapReadLine
  $code = $global:LASTEXITCODE
  $s = ''
  $h = Get-History -Count 1
  if ($global:__ckFirst) {
    $global:__ckFirst = $false
    if ($h) { $global:__ckLastId = $h.Id }
  } elseif ($h -and $h.Id -ne $global:__ckLastId) {
    $global:__ckLastId = $h.Id
    $s += __ckOsc 'cmd' ("$([int]$ok)" + [char]10 + $h.CommandLine)
  }
  $s += __ckOsc 'prompt' $PWD.ProviderPath
  $p = if ($global:__ckOrigPrompt) { & $global:__ckOrigPrompt } else { "PS $($PWD.Path)> " }
  $global:LASTEXITCODE = $code
  $s + ($p -join '') + (__ckOsc 'input' '')
}
# `prsm` for agents and people (src/main/cli.ts). A function, not prsm.cmd: passing quoted arguments
# through a batch file mangles them, so the arguments go over as JSON in PRSM_ARGS.
# Electron is a GUI program: without the pipe PowerShell would not wait for it to finish. Through the
# pipe its output is read as UTF-8, and error lines come as plain text.
if ($env:PRSM_NODE -and $env:PRSM_CLI) {
  function global:prsm {
    $env:PRSM_ARGS = ConvertTo-Json -Compress -InputObject @($args | ForEach-Object { [string]$_ })
    $env:ELECTRON_RUN_AS_NODE = '1'
    $encoding = [Console]::OutputEncoding
    [Console]::OutputEncoding = [Text.Encoding]::UTF8
    try { & $env:PRSM_NODE $env:PRSM_CLI 2>&1 | ForEach-Object { "$_" } } finally {
      [Console]::OutputEncoding = $encoding
      Remove-Item Env:\PRSM_ARGS, Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
    }
  }
}
