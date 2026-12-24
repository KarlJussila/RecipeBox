# Working in this repo

- Until 0.2.0 is installed on the first real user's Mac, edit the schema in `db.rs` in place; no migrations, backfills,
  or `SCHEMA_VERSION` bumps. After that, every change to the schema or `settings.json` includes a step that converts
  existing files, since the recipes there can't be thrown away. `.recipebox` files from older versions must keep
  importing too (`recipe_file.rs`).
- To move to another opencode version, change it with its sizes and checksums in `install.rs`, then run
  `cargo test -- --ignored`, which downloads it and tries the requests in `accounts.rs` and `jobs.rs`. No model is called:
  a made-up AI service answers the jobs.
- WebKitGTK on Linux can deadlock or flash when compositing layers come and go in the recipe grid. Keep
  `backdrop-filter`, `will-change`, and animated `transform` or `opacity` out of grid cards, or hold them still
  while scrolling.
- Test model behaviour through opencode the way the app runs it, not with direct requests to the model server.
- Before a benchmark, match the app's real settings (reasoning, sampling, context, KV cache) and the model card's
  sampling, and state them in the report.
- Run one pass on the pages that recently failed (`RB_PAGES`) before any full benchmark. To split a run across
  machines, give both the full page list and the same fresh `RB_QUEUE` folder.
