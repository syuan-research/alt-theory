$ErrorActionPreference = 'Stop'
$version = (Get-Content -Raw package.json | ConvertFrom-Json).version
if ("v$version" -ne $env:GITHUB_REF_NAME) { throw 'Release tag and version differ' }
$output = Join-Path $env:RUNNER_TEMP 'alt-theory-release'
$stage = Join-Path $env:RUNNER_TEMP 'stage/AltTheory'
$extracted = Join-Path $env:RUNNER_TEMP 'extracted'
New-Item -ItemType Directory -Path $output, $stage | Out-Null
$installer = "AltTheory-$version-win-setup.exe"
Copy-Item -LiteralPath "dist/$installer" -Destination $output
Copy-Item -Path 'dist/win-unpacked/*' -Destination $stage -Recurse
Copy-Item -LiteralPath 'scripts/release/README-How-to-Install-安装指南-Windows.md' -Destination $stage
$archive = Join-Path $output "AltTheory-$version-win.zip"
[IO.Compression.ZipFile]::CreateFromDirectory($stage, $archive, 'Optimal', $true)
[IO.Compression.ZipFile]::ExtractToDirectory($archive, $extracted)
$app = Join-Path $extracted 'AltTheory'
foreach ($file in 'alt-theory.cmd','resources/app.asar','resources/agent-assets/ALTTHEORY.md','resources/docs/en/major-updates.md') {
  if (!(Test-Path -LiteralPath (Join-Path $app $file) -PathType Leaf)) { throw "Missing $file" }
}
$env:ALT_THEORY_DATA_DIR = Join-Path $env:RUNNER_TEMP 'smoke-data'
$env:PI_CODING_AGENT_DIR = Join-Path $env:RUNNER_TEMP 'smoke-agent'
$env:ALT_THEORY_PORT = '43117'
$process = Start-Process -FilePath "$app/AltTheory.exe" -ArgumentList '--remote-debugging-port=43118' -WindowStyle Hidden -PassThru
try {
  $ready = $false
  foreach ($attempt in 1..45) {
    if ($process.HasExited) { throw 'Extracted app exited before startup' }
    Start-Sleep -Seconds 1
    try {
      $origin = 'http://127.0.0.1:43117/'
      $page = Invoke-WebRequest -Uri $origin -TimeoutSec 2
      $tabs = Invoke-RestMethod -Uri 'http://127.0.0.1:43118/json/list' -TimeoutSec 2
      if ($page.Content.Contains('id="root"') -and $tabs.url -contains $origin) { $ready = $true; break }
    } catch { continue }
  }
  if (!$ready) { throw 'Extracted app did not open its main window' }
} finally {
  if (!$process.HasExited) { $process.Kill($true) }
}
@(
  "Commit: $env:GITHUB_SHA"
  foreach ($path in $archive, (Join-Path $output $installer)) {
    $hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
    "$hash  $(Split-Path -Leaf $path)"
  }
) | Set-Content -LiteralPath "$output/BUILD-INFO-win.txt" -Encoding utf8
