# Synthetic regression tests. Never builds a real release.
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$fixture=Join-Path $root ('dist\qa-release-transaction-'+[guid]::NewGuid().ToString('N'))
$bin=Join-Path $fixture 'scripts'
$dist=Join-Path $fixture 'dist'
New-Item -ItemType Directory -Path $bin,$dist -Force | Out-Null
$builder=Join-Path $PSScriptRoot 'build-release.ps1'
$copy=Join-Path $bin 'build-release.ps1'
Copy-Item -LiteralPath $builder -Destination $copy
$passed=0
function Check([bool]$ok,[string]$name) {
    if (!$ok) { throw "FAIL $name" }
    $script:passed++
    Write-Output "PASS $name"
}
function Expect-Failure([scriptblock]$body,[string]$message) {
    $caught=$false
    try { & $body } catch {
        if ($_.Exception.Message -notlike $message) { throw }
        $caught=$true
    }
    if (!$caught) { throw "Expected error: $message" }
}
$OutputZip=Join-Path $dist 'output.zip'
$legacy=Join-Path $dist 'LootGoblinTracker-Portable'
New-Item -ItemType Directory -Path $legacy | Out-Null
[IO.File]::WriteAllText((Join-Path $legacy 'sentinel.txt'),'unrelated test folder')
[IO.File]::WriteAllText($OutputZip,'previous synthetic archive')
$old=(Get-FileHash -LiteralPath $OutputZip).Hash
Expect-Failure { & $copy -OutputZip $OutputZip -IncludeNode:$false } 'Explicit tested BinaryRoot*'
Check ((Get-FileHash -LiteralPath $OutputZip).Hash -eq $old) 'implicit stale binaries rejected before changing output'
$hashFixture='A'*64
$argsFixture=@{BinaryRoot=$fixture;LauncherSha256=$hashFixture;AsiSha256=$hashFixture;DirectViseAsiSha256=$hashFixture;IncludeNode=$false}
Expect-Failure { & $copy -OutputZip $OutputZip @argsFixture } 'Missing required file:*'
Check ((Get-FileHash -LiteralPath $OutputZip).Hash -eq $old) 'failed builder preserves existing output byte-for-byte'
Check (Test-Path -LiteralPath (Join-Path $legacy 'sentinel.txt')) 'old staging directory remains untouched'
Check (@(Get-ChildItem -LiteralPath $dist -Directory -Filter 'release-build-*').Count -eq 0) 'unique staging cleaned after early failure'
$absent=Join-Path $dist 'absent.zip'
Expect-Failure { & $copy -OutputZip $absent @argsFixture } 'Missing required file:*'
Check (!(Test-Path -LiteralPath $absent)) 'failed first build does not leave output'
[IO.File]::WriteAllText((Join-Path $fixture 'LootGoblinTracker.exe'),'not the selected tested image')
Expect-Failure { & $copy -OutputZip $OutputZip @argsFixture } 'Tested binary SHA-256 mismatch:*'
Check ((Get-FileHash -LiteralPath $OutputZip).Hash -eq $old) 'mismatched explicit launcher rejected with old output intact'
# Import only the two actual commit functions via their AST. These functions
# use synthetic caller paths and no project data, not a second implementation.
$tokens=$null; $errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile($builder,[ref]$tokens,[ref]$errors)
Check ($errors.Count -eq 0) 'builder grammar valid'
foreach($name in @('Get-ExistingOutputHash','Commit-ValidatedCandidate')) {
    $fn=@($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true))
    if($fn.Count -ne 1){throw "Missing function $name"}
    . ([scriptblock]::Create($fn[0].Extent.Text))
}
$workDir=Join-Path $dist 'commit-fixture'
New-Item -ItemType Directory -Path $workDir | Out-Null
$candidateZip=Join-Path $workDir 'candidate.zip'
Add-Type -AssemblyName System.IO.Compression.FileSystem
function New-Candidate([string]$content) {
    $src=Join-Path $workDir ('data-'+[guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $src | Out-Null
    [IO.File]::WriteAllText((Join-Path $src 'sentinel.txt'),$content)
    [IO.Compression.ZipFile]::CreateFromDirectory($src,$candidateZip)
}
$oldOutputHash=Get-ExistingOutputHash
New-Candidate 'new candidate'
$newHash=(Get-FileHash -LiteralPath $candidateZip).Hash
Commit-ValidatedCandidate
Check ((Get-FileHash -LiteralPath $OutputZip).Hash -eq $newHash) 'atomic replacement commits candidate bytes'
Check ((Get-FileHash -LiteralPath (Join-Path $workDir 'previous.zip')).Hash -eq $oldOutputHash) 'original bytes retained as recovery on replace'
Check (!(Test-Path -LiteralPath $candidateZip)) 'replacement consumes candidate'
$oldOutputHash=Get-ExistingOutputHash
New-Candidate 'third candidate'
[IO.File]::WriteAllText($OutputZip,'concurrent change')
$other=(Get-FileHash -LiteralPath $OutputZip).Hash
Expect-Failure { Commit-ValidatedCandidate } 'Release output changed*'
Check ((Get-FileHash -LiteralPath $OutputZip).Hash -eq $other) 'concurrent change refused'
Check (Test-Path -LiteralPath $candidateZip) 'candidate survives refused replacement'
$OutputZip=$absent
$oldOutputHash=Get-ExistingOutputHash
$first=(Get-FileHash -LiteralPath $candidateZip).Hash
Commit-ValidatedCandidate
Check ((Get-FileHash -LiteralPath $OutputZip).Hash -eq $first) 'first build moves validated candidate'
$OutputZip=Join-Path $dist 'appeared.zip'
$oldOutputHash=Get-ExistingOutputHash
New-Candidate 'fourth candidate'
[IO.File]::WriteAllText($OutputZip,'appeared')
Expect-Failure { Commit-ValidatedCandidate } 'Release output changed*'
Check ([IO.File]::ReadAllText($OutputZip) -eq 'appeared') 'concurrent output creation refused'
# Exercise the exact server manifest without copying any user/server records.
foreach($name in @('Copy-ItemExact','Copy-DirRecursive','Copy-ServerRuntime')) {
    $fn=@($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true))
    if($fn.Count -ne 1){throw "Missing function $name"}
    . ([scriptblock]::Create($fn[0].Extent.Text))
}
$serverFn=$fn[0]
$serverFiles=@($serverFn.FindAll({param($n) $n -is [System.Management.Automation.Language.StringConstantExpressionAst] -and $n.Value -match '^[a-zA-Z0-9_.-]+\.(js|json|py)$'},$true)|ForEach-Object {$_.Value}|Select-Object -Unique)
$root=$fixture
$stageDir=Join-Path $fixture 'privacy-stage'
$binaryHashes=@{}
New-Item -ItemType Directory -Path (Join-Path $root 'server\node_modules\ws') -Force | Out-Null
foreach($file in $serverFiles){[IO.File]::WriteAllText((Join-Path $root "server\$file"),'public synthetic stub')}
foreach($file in @('config.json','config.json.bak','state.json','update_state.json.old','private_notes.json','manual-progress.json.2026','startup.log')) {
    [IO.File]::WriteAllText((Join-Path $root "server\$file"),'synthetic private marker')
}
[IO.File]::WriteAllText((Join-Path $root 'server\node_modules\ws\index.js'),'synthetic ws')
[IO.File]::WriteAllText((Join-Path $root 'server\node_modules\unused_dependency.txt'),'not a declared dependency')
Copy-ServerRuntime
$copied=@(Get-ChildItem -LiteralPath (Join-Path $stageDir 'server') -File)
Check ($serverFiles.Count -eq 63 -and $copied.Count -eq $serverFiles.Count) 'exact public server manifest copied'
Check (@($copied | Where-Object Name -in @('config.json','config.json.bak','state.json','update_state.json.old','private_notes.json','manual-progress.json.2026','startup.log')).Count -eq 0) 'unknown and backed-up private records excluded'
Check (Test-Path -LiteralPath (Join-Path $stageDir 'server\node_modules\ws\index.js')) 'declared WebSocket dependency copied'
Check (!(Test-Path -LiteralPath (Join-Path $stageDir 'server\node_modules\unused_dependency.txt'))) 'unlisted dependency excluded'
$fn=@($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Copy-ExperimentalNativeInstaller'},$true))
if($fn.Count -ne 1){throw 'Missing optional installer copy function'}
. ([scriptblock]::Create($fn[0].Extent.Text))
# Explicit previously created synthetic fixture. Refuse actual project paths.
$fixtureRoot=(Resolve-Path -LiteralPath $fixture).Path
$projectDist=(Resolve-Path -LiteralPath (Join-Path (Split-Path -Parent $PSScriptRoot) 'dist')).Path
if ((Split-Path -Parent $fixtureRoot) -ne $projectDist -or
    (Split-Path -Leaf $fixtureRoot) -notmatch '^qa-release-transaction-[0-9a-f]{32}$') { throw 'Refusing nonsynthetic paths' }
$root=$fixtureRoot
$BinaryRoot=$fixtureRoot
$stub=Join-Path $fixtureRoot 'scripts\lmb-vise-experimental.ps1'
$directPath=Join-Path $fixtureRoot 'plugin\build\LootGoblinNativeLmbDirect.asi'
$licenseStub=Join-Path $fixtureRoot 'plugin\cpp\vise_sdk\LICENSE'
New-Item -ItemType Directory -Path (Split-Path -Parent $directPath),(Split-Path -Parent $licenseStub) -Force | Out-Null
[IO.File]::WriteAllText($directPath,'synthetic Direct VISE bytes')
[IO.File]::WriteAllText($licenseStub,'synthetic MIT notice')
$directDigest=(Get-FileHash -LiteralPath $directPath).Hash
$binaryHashes=@{'plugin\build\auto_tracker.asi'=('A'*64);'plugin\build\LootGoblinNativeLmbDirect.asi'=$directDigest}
$nl=[string][char]10
$good='$ReadonlyAsi='+[char]39+('A'*64)+[char]39+$nl+'$DirectAsi='+[char]39+$directDigest+[char]39
$bad='$ReadonlyAsi='+[char]39+('B'*64)+[char]39+$nl+'$DirectAsi='+[char]39+$directDigest+[char]39
[IO.File]::WriteAllText($stub, $good)
Copy-ExperimentalNativeInstaller
Check (Test-Path -LiteralPath (Join-Path $stageDir 'scripts\lmb-vise-experimental.ps1')) 'reviewed experimental installer included only by two explicit matched pins'
Check ((Get-FileHash -LiteralPath (Join-Path $stageDir 'plugin\build\LootGoblinNativeLmbDirect.asi')).Hash -eq $directDigest) 'separate direct artifact is verified'
Check (Test-Path -LiteralPath (Join-Path $stageDir 'plugin\cpp\vise_sdk\LICENSE')) 'direct SDK license carried'
[IO.File]::WriteAllText($stub, $bad)
Expect-Failure { Copy-ExperimentalNativeInstaller } 'Experimental Native installer pin does not match*'
Check ([IO.File]::ReadAllText((Join-Path $stageDir 'scripts\lmb-vise-experimental.ps1')) -eq $good) 'mismatched experimental installer does not overwrite staged copy'
$wrongDirect=$good.Replace($directDigest,('C'*64))
[IO.File]::WriteAllText($stub, $wrongDirect)
Expect-Failure { Copy-ExperimentalNativeInstaller } 'Experimental Native installer pin does not match*'
Check ([IO.File]::ReadAllText((Join-Path $stageDir 'scripts\lmb-vise-experimental.ps1')) -eq $good) 'wrong Direct VISE pin rejected'
[IO.File]::WriteAllText($stub,$good)
[IO.File]::WriteAllText($directPath,'wrong candidate')
Expect-Failure { Copy-ExperimentalNativeInstaller } 'Tested binary SHA-256 mismatch:*'
Check ($true) 'direct artifact drift rejected before archive validation'
Write-Output ("{0}/{0} release transaction assertions passed; synthetic fixture: {1}" -f $passed,$fixture)
