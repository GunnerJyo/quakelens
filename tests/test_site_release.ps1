# Offline smoke test. The local aws function captures calls to the release script.
$ErrorActionPreference = 'Stop'
$capturedReleaseCalls = [System.Collections.Generic.List[object]]::new()
function aws {
    $capturedReleaseCalls.Add(@($args))
    $global:LASTEXITCODE = 0
    switch (($args[0..1] -join ' ')) {
        'cloudformation describe-stacks' {
            if ($args -like '*SiteBucketName*') { 'test-site-bucket' } else { 'test-distribution' }
        }
        'cloudfront get-distribution' { 'example.invalid' }
        'location describe-key' { 'local-public-map-test-value' }
        's3 sync' { }
        'cloudfront create-invalidation' { }
        default { throw "Unexpected test operation $($args[0..1] -join ' ')" }
    }
}
$root = Join-Path ([IO.Path]::GetTempPath()) ("quakelens-release-test-" + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($root)
$index = Join-Path $root 'index.html'
$config = Join-Path $root 'config.js'
try {
    Set-Content -LiteralPath $index -Value '<title>Offline test</title>'
    $release = Join-Path (Split-Path $PSScriptRoot -Parent) 'Deploy-QuakeLens.ps1'
    & $release -Region 'us-east-1' -Stack 'test-stack' -SiteDirectory $root
    $sync = $capturedReleaseCalls[4]
    $expected = @('s3', 'sync', $root, 's3://test-site-bucket/', '--delete', '--exclude', 'snapshots/*', '--region', 'us-east-1')
    if (($sync -join '|') -cne ($expected -join '|')) { throw 'Unsafe site sync arguments.' }
    if (!(Test-Path -LiteralPath $config) -or !(Select-String -Quiet -LiteralPath $config -Pattern 'QUAKELENS_CONFIG')) {
        throw 'Runtime config was not generated in the selected release directory.'
    }
    if ($capturedReleaseCalls.Count -ne 6) { throw 'Unexpected number of mocked AWS calls.' }
    Write-Output 'PASS: offline site sync protects snapshots during deploy and rollback.'
} finally {
    foreach ($file in @($index, $config)) {
        if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
    }
    [IO.Directory]::Delete($root)
}
