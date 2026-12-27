# Offline save evidence diff (development tool, 1.7.x)

This is an experimental, read-only research tool, not a save editor, tracker, or gameplay-completion rule. It is not part of the installed Full/Lite runtime or release. It never searches for game saves, derives a map position, changes the catalogue, or communicates with a server.

## Controlled test procedure

1. Take a **copy** of a game-written save before a single deliberately chosen action. Observe the actual action (e.g. open a particular container, photograph a particular poster, or successfully conclude a particular encounter) and separately record the object/scene and outcome; do not conclude anything from a visit alone.
2. Save normally to the **same slot** after the action, take a second distinct copy, and close the game before comparing. If possible also take a visit-only, cancelled or failed-action control pair and a repeat pair. Do not compare saves from different playthroughs or continued gameplay with several simultaneous actions.
3. Run from the project root (replace example placeholders with the actual copied fixtures):

```powershell
python -B scripts/diff-save-evidence.py --copied-fixtures "<copied-before.jsav>" "<copied-after.jsav>"
python -B scripts/diff-save-evidence.py --copied-fixtures "<copied-before.jsav>" "<copied-after.jsav>" --candidate 0x6b0a8203 --max-changes 50
```

`--candidate` is an exact eight-hex-digit hash filter, repeatable up to 128 times (it matches any identity component, not a fuzzy text or coordinate search). Inspect the whole comparison first if the candidate is unknown. Standard output contains JSON; only redirect to a new report file if desired. Neither input file is written. Exit 2 means the input/format/pairing is invalid or no family is comparable; an empty valid diff is not evidence that an action did not occur.

Supported inputs: structurally valid decrypted indexed `JSAV` copies, or **unencrypted** ASAV story copies with valid header checksum, known story kind/mode/platform, valid slot and bounded LZ4 payload. Both ASAV copies must have the same header slot/platform/kind/mode. Raw JSAV copies do not expose enough reliable header identity to prove a same-slot pair: the explicit `--copied-fixtures` flag acknowledges that responsibility. Mixed formats, encrypted ASAV, plaintext export JSON, symlink/reparse files and same physical file (including a hardlink) are refused. No encryption keys are searched for, requested, or read. Unknown schema versions are not guessed.

## Focused unidentified-key comparison

```powershell
python -B scripts/diff-save-evidence.py --copied-fixtures "<copied-before.jsav>" "<copied-after.jsav>" --unidentified-only
```

This mode reads the current unresolved IDs from the local tracker catalogue (47 at the December 27 research checkpoint), not every historical key or a hard-coded list. It accepts no extra `--candidate` filters and refuses invalid or inconsistent catalogue data instead of widening the comparison. It does not look for saves, use account or game configuration, or fetch data. Only exact `['U', hash]` rows are reported. The same strict indexed collectible section validation applies; an InfiniteCollectibles or unrelated stat/tag with the same hash is not a match.

The `rows` list classifies each unresolved key as `changed` (both exact rows present, raw `flags` differ), `unchanged` (both present and equal), or `unknown` (one or both exact rows absent, invalid or ambiguous). A missing or invalid side is `null`, never zero. A structurally recognized pair can return only unknown observations even when no collectible section is comparable; check `families.collectibles` for why. `--max-changes` caps only reported `changed` rows, not unchanged/unknown observations. `counts` and `totalChanges` reflect the whole comparison, and `omittedChanges` counts any capped changed rows. A changed flag remains an observation, **not** a confirmed item, alias, shared acquisition, GPS position, or completion rule. Repeat and negative controls are still necessary.

## ContentPools: controlled course and race tests

`--content-pools` selects only the indexed game-written ContentPools section. It never uses map locations, reads other evidence sections, or treats a record as a completion. To narrow the output, `--candidate` can select an exact 8-digit pool or result key, and `--content-id` an exact 16-digit ContentId; repeat either filter as needed. When both are present the observation must match both filters. These flags cannot be combined with `--unidentified-only`.

```powershell
python -B scripts/diff-save-evidence.py --copied-fixtures "<copy-before.jsav>" "<copy-after.jsav>" --content-pools --candidate 0x84f50707
python -B scripts/diff-save-evidence.py --copied-fixtures "<copy-before.jsav>" "<copy-after.jsav>" --content-pools --content-id "<exact 16 hex digits>"
```

Identity is `[poolHash8, contentId16, unlockHash8]`. ContentId is parsed as an exact unsigned 64-bit JSON integer and returned as a fixed-width hex string (safe for downstream JS). Record appearance/disappearance is observed as `present`/`null`, not true/false. A malformed record, duplicate key/pair/pool, or duplicate section makes the ContentPools evidence uncomparable, even if the disputed row is outside the chosen filter. Pool-level unlocks and other fields are not shown.

For ordinary races, compare baseline to a controlled quit or non-win first and then to a separately observed win on the same named route. Record the source map marker, selected course, finish and position separately. The game can append more than one 64-bit ContentId for a single race. Do not equate pool presence, `finished`, `failed`, or any aggregate count with an individual course win. For the underlying typed schema and observed finish/result distinctions see [Save Garage activity observations](https://github.com/NotHGM/save-garage/blob/c363c6d6156289582c9a40691020e466f960ae3e/engine/activities2.py). Use the default mode separately to inspect a known `--candidate` stat qualifier; ContentPools mode does not imply a crosswalk between them.

## Reading observations

- `collectibles` identity `[U|I, hash]` = UniqueCollectibles or InfiniteCollectibles. Exact raw `flags` plus I `foundCount`/`turnedInCount`; timestamp changes alone are intentionally omitted. Requires both known native table sizes (722/887) and complete typed columns. The known ambiguous meteorite hash `bb37d528` is excluded rather than assigned to either duplicate. Duplicate other identities invalidate the family.
- `stats` identity `[base, qualifier, owner, rawType]` (all hashes exact). Small integral and Boolean states can be read; floats, int64 and larger integer values are redacted before output, even when changed. No monetary fields are explicitly decoded and absolute timestamps are omitted. A small raw integer could still correspond to a game balance or other gameplay statistic; use exact candidate filtering before sharing. Different typed group for same identity is ambiguous, not a valid additional row.
- `cooldowns` identity `["cooldown", familyHash, variationIndex, category]` or `["engagement", familyHash]`. Free/timed/never transitions (absolute expiry omitted), plus observed family counters. Timed-to-timed expiration changes are intentionally omitted. Engagement counters are not evidence of success; consumed or permanent cooldown alone does not establish whether an encounter succeeded, was failed or skipped.
- `contentTags` and `scriptFlow` identities are exact tag/node hashes; row appearance or disappearance is an observation, **not** a discovered mission, completion or confirmed location. Only documented exact game-written success/failure correlations, ideally repeated with negative controls and reviewed independently, can justify future autotracking rules.
- `families.*.before/after` report valid, missing, or invalid/ambiguous. A missing/invalid family on either side is not compared; absence of a comparable row is `null`, never imputed zero. A `row_disappeared` is only lack of that row in the second comparable table. Duplicate indexed section, malformed hash/type/index, non-finite scalar, or inconsistent columns do not become proof.
- The cap (default 1,000 changes, maximum 5,000; 64 MiB per copied input, 8 MiB per evidence section, 100,000 rows per family; 8,192 indexed sections) prevents unbounded result output. `totalChanges` includes all filtered comparisons; `omittedChanges` counts those beyond the cap. No output fields are accepted by the tracker. JSON includes `observationsOnly: true` and `automaticCompletion: false`.

For user privacy, the tool outputs no filenames, directory paths, save titles, slot names, raw timestamps, coordinate arrays, inventory names, header values, raw document text, or encryption keys. Hashes and limited state values can still reveal game progress; share only the rows relevant to a specific test. Errors are generic, not raw parser exceptions or file contents. A caller may independently review decoded evidence, but no auto-discovery or save mutation is supported.

## Verification

```powershell
node --test server/test/save_evidence_diff.test.js
```

The fixture suite uses generated synthetic indexed JSAV/unencrypted ASAV data only, checks that input bytes are unchanged, and covers exact flags/counts, unidentified-only scope and malformed catalogue refusal, stat type/owner, tag/node observation, cooldown state, filtered/capped output, privacy redaction, invalid/missing/duplicate evidence, corrupt extents, same-slot ASAV refusal, encrypted and mixed-format refusal, same-file/hardlink refusal, and oversize inputs. No real save, game, installed files, or live user data were examined. The tool has not yet been validated using a user-authorized real copied before/after pair, so it remains research tooling only.
