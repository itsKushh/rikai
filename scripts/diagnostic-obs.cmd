@echo off
setlocal
chcp 65001 >nul
echo Diagnostic Rikai - source OBS
echo Ouvrez Musique en direct, passez au titre suivant puis mettez en pause.
echo Le test dure 25 secondes et se termine automatiquement.
powershell.exe -NoLogo -NoProfile -Command ^
  "$ErrorActionPreference = 'Stop';" ^
  "$report = Join-Path $env:TEMP ('Rikai-OBS-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.txt');" ^
  "function Say([string]$message) { $line = (Get-Date -Format 'HH:mm:ss') + '  ' + $message; Write-Host $line; [IO.File]::AppendAllText($report, $line + [Environment]::NewLine) };" ^
  "Say ('Rapport : ' + $report);" ^
  "try {" ^
  "  $config = Join-Path $env:LOCALAPPDATA 'Rikai/music/widget.json';" ^
  "  if (!(Test-Path -LiteralPath $config)) { throw 'Profil musical introuvable. Ouvrez le module dans Rikai.' };" ^
  "  $key = (Get-Content -LiteralPath $config -Raw -Encoding UTF8 | ConvertFrom-Json).source;" ^
  "  if ($key -cnotmatch '^[A-Za-z0-9_-]{32,80}$') { throw 'Adresse de lecture absente du profil.' };" ^
  "  Add-Type -AssemblyName System.Net.Http;" ^
  "  $handler = New-Object System.Net.Http.HttpClientHandler; $handler.UseProxy = $false; $handler.AllowAutoRedirect = $false;" ^
  "  $client = [System.Net.Http.HttpClient]::new($handler); $client.Timeout = [TimeSpan]::FromSeconds(2);" ^
  "  $url = 'http://127.0.0.1:43821/obs/' + $key + '/state?after=-1';" ^
  "  Say 'Lecture du premier état (délai maximal de deux secondes par requête)…';" ^
  "  $watch = [Diagnostics.Stopwatch]::StartNew(); $last = $null; $frames = 0; $misses = 0;" ^
  "  while ($watch.Elapsed.TotalSeconds -lt 25) {" ^
  "    $reply = $null;" ^
  "    try {" ^
  "      $reply = $client.GetAsync($url).GetAwaiter().GetResult();" ^
  "      if (!$reply.IsSuccessStatusCode) { Say ('Adresse OBS refusée ou périmée (HTTP ' + [int]$reply.StatusCode + '). Recopiez-la depuis Rikai.'); break };" ^
  "      $state = $reply.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json;" ^
  "      if ($null -eq $state.track -or $null -eq $state.visible) { Say 'Réponse illisible du service musical.'; break };" ^
  "      $visible = if ($state.visible) { 'Visible' } else { 'Masqué' };" ^
  "      $label = (($visible + ' | ' + $state.track.title + ' | ' + $state.track.artist) -replace '[\r\n]+',' ');" ^
  "      if ($label -ne $last) { Say $label; $last = $label } else { Say ('Service joignable | état inchangé | ' + $visible) }; $frames++;" ^
  "    } catch { $misses++; $last = $null; if ($_.Exception.GetBaseException() -is [OperationCanceledException]) { Say 'Aucune réponse sous deux secondes. Le service musical ne répond pas.' } else { Say 'Connexion locale interrompue ou refusée. Vérifiez que le module est ouvert dans Rikai.' } }" ^
  "    finally { if ($null -ne $reply) { $reply.Dispose() } };" ^
  "    Start-Sleep -Milliseconds 1000;" ^
  "  }; Say ('Terminé. Réponses reçues : ' + $frames + ' | requêtes sans réponse : ' + $misses);" ^
  "} catch { Say $_.Exception.Message } finally { if ($client) { $client.Dispose() } }; Write-Host ('Rapport enregistré dans ' + $report)"
echo.
pause
