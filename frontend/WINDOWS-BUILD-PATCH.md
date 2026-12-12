# Windows build fixes

This archive carries the two corrections proven on the older Windows project: clone the serialized MapLibre water layer instead of its runtime object, and run Vitest and Node test suites separately. The latest archive itself still needs Windows typecheck, build, and runtime verification. All 23 standalone tests passed before packaging. Existing assets and source modules are preserved.
