$node = "C:\Program Files\cursor\resources\app\resources\helpers\node.exe"
if (-not (Test-Path $node)) { $node = "node" }
& $node (Join-Path $PSScriptRoot "server.mjs")
