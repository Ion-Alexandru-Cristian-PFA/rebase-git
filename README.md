<div align="center">
  <img src="https://raw.githubusercontent.com/Ion-Alexandru-Cristian-PFA/rebase-git/main/src/apps/desktop/assets/icon.png" alt="" width="128" height="128">
  <h1>Rebase</h1>
  <p><strong>A fast local Git client for macOS, Windows, and Linux.</strong></p>
</div>

Rebase is a desktop and browser app for working with Git repositories. Browse commit history,
switch branches, and move between projects in a fast interface built for large codebases.

The project is under active development and is not ready for day-to-day use yet.

## Install the desktop app

Install Git 2.35 or newer, then download Rebase from the
[latest release](https://github.com/Ion-Alexandru-Cristian-PFA/rebase-git/releases/latest).

| System | Download | Install |
| --- | --- | --- |
| macOS | `.dmg`, `arm64` for Apple silicon or `x64` for Intel | Open the disk image and drag Rebase into Applications. |
| Windows | `.exe` | Run the installer. |
| Linux | `.AppImage` | Allow the file to run as a program in its properties, then open it. |
| Debian / Ubuntu | `.deb` | Open the package with your software installer. |

## Run in your browser

Install Git 2.35 or newer, then install the `rebase` command.

On macOS, Linux and WSL:

```bash
curl -fsSL https://rebase-git.com/install.sh | sh
```

On Windows, in PowerShell:

```powershell
irm https://rebase-git.com/install.ps1 | iex
```

Run `rebase` to open it in your default browser, and `rebase update` to update it. On WSL, run the commands in your Linux terminal.

To use Rebase from another device, start it on your tailnet or your local network and open the printed link there:

```bash
rebase open --host tailscale --no-browser
```

## Run from source

You need Node.js 24, pnpm 11.22.0, and Git 2.35 or newer.

```bash
git clone https://github.com/Ion-Alexandru-Cristian-PFA/rebase-git.git
cd rebase-git
corepack enable pnpm
pnpm install
pnpm build:web
pnpm dev:server
```

For the desktop host, run:

```bash
pnpm dev:electron
```

Every other command lives in `package.json`.

## License

Apache-2.0. See [LICENSE](LICENSE).
