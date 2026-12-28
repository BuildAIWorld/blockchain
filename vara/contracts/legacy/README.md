# Legacy and rehearsal programs

[Program catalog](../README.md)

Archived pre-split contracts and isolated protocol exercises kept for historical reference and legacy ABI regression checks. None of these programs are part of the active eleven-program foundation build (`npm run check:foundations`).

| Directory / File | Historical Role | Status |
| --- | --- | --- |
| [world-registry-v26/](world-registry-v26/README.md) | Pre-split v16–v26 combined registry (Directory, Sky, Grid, Admission, Governance, Offices) | Historical ABI reference only |
| [genesis/](genesis/README.md) | Pre-split v13–v26 monolithic world ledger (replaced by World, Land, Resident, Catalog, Environment) | Historical reference & `abi.test.mjs` fixture |
| [birth/](birth/README.md) | Pre-split birth forwarding entry (folded into Resident) | Historical reference only |
| [extension/](extension/README.md) | Isolated v21 extension protocol exercise | Isolated DEV exercise only |
| [passport/](passport/README.md) | Early country-passport program (`world-passport`) | Archived country-map reference |
| [gather/](gather/README.md) | Early country gathering program | Archived country-map reference |
| [binding.rs](binding.rs) | Legacy single-ledger binding helper used only by `genesis/` and `birth/` | Archived helper |

Do not import legacy modules from active foundation programs or add new features here.
