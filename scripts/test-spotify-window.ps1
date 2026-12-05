$ErrorActionPreference = 'Stop'
$runtime = Get-ChildItem "${env:ProgramFiles(x86)}/Microsoft/EdgeWebView/Application/*/msedgewebview2.exe" -ErrorAction SilentlyContinue
if (-not $runtime) {
  $bootstrap = Join-Path $env:RUNNER_TEMP 'MicrosoftEdgeWebview2Setup.exe'
  Invoke-WebRequest 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $bootstrap
  $sig = Get-AuthenticodeSignature $bootstrap
  if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'Microsoft Corporation') { throw 'Signature WebView2 invalide.' }
  $setup = Start-Process $bootstrap -ArgumentList '/silent','/install' -PassThru -Wait
  if ($setup.ExitCode -ne 0) { throw "WebView2 : $($setup.ExitCode)" }
}
$version = (Select-String -Path Cargo.toml -Pattern '^version = "([^"]+)"').Matches[0].Groups[1].Value
uv run --isolated --no-project --python 3.12 --with playwright --with pillow --with cryptography --with requests python scripts/test-music-window.py "$env:RUNNER_TEMP/Rikai-install-$version/rikai.exe" dist/music-previews
exit $LASTEXITCODE
