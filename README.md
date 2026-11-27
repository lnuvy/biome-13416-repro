# Reproduction for biomejs/biome#13416

`biome.json` force-ignores `ignored/`. `ignored/worktree/biome.json` stands in for the configuration of a git worktree placed in that directory.

`repro.mjs` starts the Biome language server (`biome lsp-proxy`), sends `workspace/didChangeWatchedFiles` the way an editor does when a file is saved, and counts project scans (`$/progress` begin notifications). It runs `biome stop` at the end.

## Run

```sh
npm install
npm run repro
```

## Actual (`@biomejs/biome` 2.6.9)

```
Initial project scans: 1
Project scans after 3 notifications for ignored/worktree/biome.json: 3 (expected 0)
Project scans after 1 notification for biome.json: 1 (expected 1)
```

## Expected

No project scan for notifications about files in the force-ignored directory. The notification for the root `biome.json` still triggers one scan.
