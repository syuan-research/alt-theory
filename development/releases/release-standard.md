# Desktop builds and releases

## Local trial

For development, testing and personal use, run `npm run build:electron`.
On Windows, close the app and server from this checkout first. Hand over
`dist/win-unpacked/AltTheory.exe` without a ZIP. No publication or additional
acceptance steps are needed for a trial.

## Publish

On main, commit the product changes and prepare the three changelogs and
both in-app timelines. Keep approved wording. With Git and the GitHub CLI
signed in, run one command, substituting the release version:

```sh
npm run release -- 2.4.0
```

This publishes a regular GitHub Release with a Beta title for v2.
The command commits the five notes and version fields, pushes main and
the tag together, then follows [Actions](../../.github/workflows/release.yml).
A new vX.Y.Z tag triggers publication. Windows and macOS build in parallel,
check the extracted apps and publish the installer, both ZIPs and checksums
together. No local build is required.

Windows always uses `dist/win-unpacked/AltTheory.exe` for trials and releases.
Reuse a matching local build. Otherwise the command replaces it with the
cloud build and removes the temporary files. If Windows locks the app,
close it and repeat the same command. An already published tag only needs
local sync. Give the owner the executable path and release link.
For a transient Actions failure use **Re-run failed jobs**.

Use `--dry-run` for a preview. Keep [writing guidance](release-note-review.md)
and the [installation template](../../scripts/release/page.md) separate from
the release run. Reuse prior checks. Test changes to installers, migration
or packaging when developing them. Refresh models.dev independently.
