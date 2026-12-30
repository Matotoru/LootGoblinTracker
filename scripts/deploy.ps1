# Explicit runner only. Modern deployments use the same receipts as Setup.
[CmdletBinding()]
param(
    [Alias('RunnerDir')][string]$VodkaDir,
    [ValidateSet('vodka','larpcity','victory','manual','position')][string]$RuntimeMode='vodka',
    [ValidateSet('all','asi','vise','vicehook')][string]$Mode='all',
    [string]$PluginDir,
    [switch]$DryRun,
    [switch]$Force
)
$ErrorActionPreference='Stop'
if (!$VodkaDir) {throw 'Specify -RunnerDir with the folder containing the runner core.'}
$root=(Resolve-Path -LiteralPath $VodkaDir).ProviderPath
$repo=Split-Path -Parent $PSScriptRoot

# Preserve the original standalone developer artifact flow on legacy VODKA.
# Never enumerate arbitrary ASIs, install auto_tracker.asi loose or replace a file.
if ($PluginDir -and $RuntimeMode -eq 'vodka' -and (Test-Path -LiteralPath "$root\vodka.exe" -PathType Leaf)) {
    . "$PSScriptRoot\port-resolver.ps1"
    if ($env:LARP_NO_MODS -eq '1' -and $DryRun) {
        Write-Output '[WARN] LARP_NO_MODS=1: deployment disabled.'
        exit 0
    }
    $port=Resolve-TrackerPort $root 'vodka'
    if (!$DryRun) {Assert-RunnerClosed $port.Exe}
    $plan=@()
    if ($Mode -ne 'vise') {
        if (Test-Path -LiteralPath "$root\mods\vicehook.dll" -PathType Leaf) {Write-Output 'Detected vicehook.dll'}
        elseif ($Mode -eq 'vicehook') {throw 'Missing vicehook.dll'}
        $src=@('build\Release','build\RelWithDebInfo','build','out','bin','.' | ForEach-Object {
            Join-Path $PluginDir "$_\LootGoblinMod.asi"
        } | Where-Object {Test-Path -LiteralPath $_ -PathType Leaf})
        if (!$src.Count) {throw 'Missing legacy LootGoblinMod.asi. Use Setup for ScriptHook VI.'}
        $plan+=@{From=$src[0];To="$root\mods\LootGoblinMod.asi"}
    }
    if ($Mode -in 'all','vise') {
        if (!(Test-Path -LiteralPath "$root\vise_core.dll" -PathType Leaf)) {throw 'Missing VISE core.'}
        $plan+=@{From="$PluginDir\vise\auto_tracker.luau";To="$root\scripts\auto_tracker.luau"}
    }
    foreach ($step in $plan) {
        Assert-PlainDirectory ([IO.Path]::GetDirectoryName($step.To))
        if (!(Test-Path -LiteralPath $step.From -PathType Leaf)) {throw "Missing source: $($step.From)"}
        if ((Test-Path -LiteralPath $step.To) -and (Get-FileHash -LiteralPath $step.From).Hash -ne (Get-FileHash -LiteralPath $step.To).Hash) {
            throw "Existing file differs: $($step.To)"
        }
    }
    foreach ($step in $plan) {
        if ($DryRun) {Write-Output "[DRY-RUN] $($step.To)";continue}
        if (!(Test-Path -LiteralPath $step.To)) {
            [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($step.To))
            [IO.File]::Copy($step.From,$step.To,$false)
        }
        Write-Output "[OK] $($step.To)"
    }
    exit 0
}
if ($Mode -eq 'vicehook' -or $PluginDir) {throw 'Custom artifacts require the legacy developer layout.'}
$node=Join-Path $repo 'node.exe'
if (!(Test-Path -LiteralPath $node)) {$node=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source}
& $node "$repo\server\port_resolver.js" deploy $RuntimeMode $root $Mode $DryRun.IsPresent
exit $LASTEXITCODE
