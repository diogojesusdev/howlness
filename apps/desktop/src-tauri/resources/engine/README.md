The desktop app runs the engine from source in development (node + tsx).

For a release bundle, run:

    node scripts/package-engine.mjs

That writes `main.mjs` and its production `node_modules` here, and
`tauri build` copies this folder into the installed app.
