# Builds the zip to upload to the Chrome Web Store.
# Only the files the extension needs are included (no tests, docs or git data).
# Entries are written with forward slashes: Compress-Archive on Windows
# PowerShell 5.1 uses backslashes, which the Chrome Web Store can reject.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$manifest = Get-Content -Raw -Path (Join-Path $root 'manifest.json') | ConvertFrom-Json
$version = $manifest.version

$dist = Join-Path $root 'dist'
New-Item -ItemType Directory -Force -Path $dist | Out-Null
$zipPath = Join-Path $dist "account-switcher-itchio-$version.zip"
if (Test-Path $zipPath) { Remove-Item -Force $zipPath }

$files = @(Get-Item (Join-Path $root 'manifest.json'))
foreach ($dir in @('_locales', 'assets/icons', 'src')) {
    $files += Get-ChildItem -Path (Join-Path $root $dir) -Recurse -File |
        Where-Object { $_.Name -notin @('desktop.ini', '.DS_Store', 'Thumbs.db') }
}

$zip = [System.IO.Compression.ZipFile]::Open($zipPath, 'Create')
try {
    foreach ($file in $files) {
        $entryName = $file.FullName.Substring($root.Length).TrimStart('\', '/').Replace('\', '/')
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
            $zip, $file.FullName, $entryName, [System.IO.Compression.CompressionLevel]::Optimal
        ) | Out-Null
    }
} finally {
    $zip.Dispose()
}

Write-Host "Created $zipPath ($($files.Count) files)"
