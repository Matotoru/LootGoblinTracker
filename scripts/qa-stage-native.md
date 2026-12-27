# Isolated native QA builder (development only)

Run from the checkout, with a specific previously tested native ASI and its verified SHA-256. Never pass the default `plugin/build` path or a game installation.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\qa-stage-native.ps1 -AsiPath .\dist\qa-EXAMPLE\native\auto_tracker.asi -AsiSha256 <64-digit-verified-hash>
```

The runner creates a new unique `dist/qa-staged-native-*` snapshot, uses only allowlisted source and public catalog/runtime dependencies, excludes personal configs/keys/progress and verifies every input copied by hash. It calls both existing build entry points only inside that snapshot. It clears inherited `LITE_COMPARE_FILE`, executes the synthetic fixture, verifies the embedded Lite ASI and checks original stable artifacts did not change. Input and output manifests are retained with the isolated binaries. `-StageOnly` copies the allowlisted inputs for inspection without executing builds. The runner does not launch GTA, read real saves, install anything, build a release ZIP, scan Defender or publish. Full actual browser, upgrade and live acceptance are separate gates. It assumes changes are quiescent; concurrent changes during copying fail validation.

To run the deterministic Full/Lite parser differential against that exact QA output, use `python -B lite/qa_differential.py dist/qa-staged-native-<id>` (replace the placeholder with the actual reported name). This uses synthetic fixtures only.

For a later **authorized release** (not this QA run), the Full packaging script now requires -BinaryRoot, -LauncherSha256, -AsiSha256, and -DirectViseAsiSha256 from an explicitly tested isolated build. BinaryRoot contains LootGoblinTracker.exe, plugin/build/auto_tracker.asi and plugin/build/LootGoblinNativeLmbDirect.asi; use their verified 64-digit SHA-256 digests, not the checkout's stale installed/default binaries. The builder checks both copied bytes and final ZIP entries. It stages in a unique sibling workspace and replaces an existing output only after archive verification; a failure preserves prior output/recovery. Run powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\test-release-transaction.ps1 for synthetic transaction regressions. Defender, version alignment, packaging and actual game acceptance are still separate release gates.

For the optional Direct VISE QA artifact, also pass -DirectViseAsiPath and -DirectViseAsiSha256 together to this stage runner. It copies the independently tested ASI only into the explicit temporary snapshot and hashes it; Lite does not install or include this Direct VISE artifact. The future Full pack checks both installer pins and includes the official SDK MIT license. The separate opt-in installer never runs automatically.
