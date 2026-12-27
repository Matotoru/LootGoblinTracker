# Coverage status (development only)

`node scripts/qa-coverage-status.js` emits a report from current local source catalogue and actual shared Full/Lite binding validation, without reading user progress or real saves, running GTA, or modifying data.

- `mapPins` are physical display records; alternative starts or multiple placements need not be distinct collectibles.
- `strictTypedPins` / `genericTypedPins` are validated catalog bindings, not verified live completion in the game. The two sets are disjoint.
- `liveRuleRows` include conditional or reserved rules; `liveManualOnly` identifies the existing phone reservations, not possible autocompletion. `liveMeasuredModelPins` is a subset with reviewed model and elevation, not proof of an open object.
- `sourceReviewScopePins` is the number of records eligible for the existing guide/position review path; `sourceReviewPending` is the unresolved subset, not proof of exact authored geometry. `null` means outside its review scope. A category with additional pins outside that scope must not be described as fully reviewed. `phoneGeometry.exactSourcePositions` relies on the separately guarded local CMapData descriptor.
- `trackedLogicalEntries` is the tracker's logical representation with proven groups collapsed, not a claim about the actual number of unique events in GTA.
- `unknownCollectibleIds` is from authoritative local metadata; `gallery.missingImageFields` counts absent fields, not correctness of existing images. Do not treat any metric as game's 100% completion.

`ordinaryRaceProof` distinguishes cumulative ContentPools, exact first-only, first-or-strict historical win, and typed win plus corroborating course time. It is the number of logical route bindings, not surveyed race coordinates or actual gameplay verification.
