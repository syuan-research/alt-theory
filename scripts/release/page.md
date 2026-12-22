[简体中文](https://github.com/syuan-research/alt-theory/blob/v{X.Y.Z}/CHANGELOG.zh-Hans.md) · [繁體中文](https://github.com/syuan-research/alt-theory/blob/v{X.Y.Z}/CHANGELOG.zh-Hant-HK.md)

## Important note

We are still working on simplifying the installation process.

We highly recommend reading `README-How-to-Install-安装指南` in the downloaded ZIP.

macOS 应用安装目前流程较长，我们会在后续提供更简单的安装途径，请您谅解。压缩包内 `README-How-to-Install-安装指南` 有完整安装使用流程。

### Windows: install or run the portable app

- **Installer.** Download and run `AltTheory-{X.Y.Z}-win-setup.exe`. Choose
  **Only for me** for a user-level install. The default folder is
  `%LOCALAPPDATA%\Programs\AltTheory`. To upgrade, close Alt Theory and run
  the new installer for the same user and installation folder. Setup and
  uninstall preserve your conversations and settings under
  `%USERPROFILE%\.alt-theory`.
- **Portable ZIP.** Download `AltTheory-{X.Y.Z}-win.zip`, extract the complete
  `AltTheory` folder, and run `AltTheory.exe`. If extraction fails because
  the path is too long, extract to a folder with a shorter path.

The installer and app are unsigned. Windows SmartScreen may show a warning.
Check the download against its SHA-256 in this release's `BUILD-INFO-win.txt`
before choosing **More info → Run anyway** if Windows offers it.

### macOS: download and launch

1. Download `AltTheory-{X.Y.Z}-mac.zip` and unpack the complete `AltTheory`
   folder in Downloads.
2. Right-click `Fix-Open.command`, choose **Open**, then confirm **Open**.
3. Open `AltTheory.app`. Go to **System Settings → Privacy & Security →
   Open Anyway**, authenticate, and confirm **Open**.
4. Use the app there or move it to Applications.

Alternatively, run
`xattr -dr com.apple.quarantine "$HOME/Downloads/AltTheory/AltTheory.app"` in
Terminal; replace the path if needed. Use either fix only for this release's
ZIP. Apple Silicon only; `BUILD-INFO-mac.txt` carries the SHA-256.
