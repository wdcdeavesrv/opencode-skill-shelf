param([Parameter(Mandatory=$true)][string]$Archive, [string]$Destination)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($Archive)
try {
  if ($zip.Entries.Count -gt 6000) { throw 'count' }
  $total = 0L
  $files = @{}
  foreach ($entry in $zip.Entries) {
    $name = $entry.FullName.Replace('\','/')
    if ($name.EndsWith('/')) { continue }
    if ($name -match '(^|/)__MACOSX/|(^|/)\.DS_Store$') { continue }
    if ($name.Length -gt 800 -or $files.ContainsKey($name) -or (($entry.ExternalAttributes -shr 16) -band 0xf000) -eq 0xa000) { throw 'entry' }
    foreach ($part in $name.Split('/')) {
      if (!$part -or $part -match '[<>:"|?*\x00-\x1f\ufffd]|[. ]$|^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)|^\.(git|env)(\.|$)') { throw 'path' }
    }
    $total += $entry.Length
    if ($total -gt 100MB -or $entry.Length -lt 0) { throw 'size' }
    $files.Add($name,$entry)
  }
  $roots = @($files.Keys | Where-Object { $_ -cmatch '(^|/)SKILL\.md$' } | Sort-Object Length)
  if (!$roots.Count) { throw 'missing' }
  $prefix = $roots[0].Substring(0,$roots[0].Length-8)
  foreach ($root in $roots) { if (!$root.StartsWith($prefix,[StringComparison]::Ordinal)) { throw 'multiple' } }
  $count = 0
  foreach ($name in $files.Keys) {
    if (!$name.StartsWith($prefix,[StringComparison]::Ordinal)) { continue }
    $count++
    if (!$Destination) { continue }
    $dest = [IO.Path]::GetFullPath([IO.Path]::Combine($Destination,$name.Substring($prefix.Length)))
    if (!$dest.StartsWith($Destination+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'path' }
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest))
    $stream = $files[$name].Open()
    try {
      $output = [IO.File]::Open($dest,[IO.FileMode]::CreateNew)
      try {
        $buf = [byte[]]::new(65536)
        while (($n = $stream.Read($buf,0,$buf.Length)) -gt 0) {
          if ($output.Position + $n -gt $files[$name].Length) { throw 'size' }
          $output.Write($buf,0,$n)
        }
        if ($output.Length -ne $files[$name].Length) { throw 'incomplete' }
      } finally { $output.Dispose() }
    } finally { $stream.Dispose() }
  }
  @{ folder=$prefix.TrimEnd('/').Split('/')[-1]; count=$count } | ConvertTo-Json -Compress
} finally { $zip.Dispose() }
