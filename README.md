# Git Bundle Transport

Local VS Code/Cursor extension for moving Git work through `.bundle` files in a shared folder.

## How to use

After installing or reloading the editor, open the `Explorer` sidebar.

A dedicated `Bundles` icon also appears in the left sidebar. Click it to open the visual `Git Bundle Transport` panel. It has buttons to:

- export the current project state to a new `.bundle` with `--all`;
- import a branch from a `.bundle`;
- export the current branch to a `.bundle`;
- fetch a received `.bundle` and merge it;
- fetch without merging, leaving `FETCH_HEAD` ready;
- clone a repository from a `.bundle`;
- open the shared folder.

You can also use the Command Palette with `Ctrl+Shift+P` and search for `Git Bundle`.

Default shortcut to open the panel:

- Linux/Windows: `Ctrl+Alt+Shift+B`
- macOS: `Cmd+Alt+Shift+B`

## Commands

- `Git Bundle: Export Current Project State`: creates a full bundle in the shared folder with `git bundle create <file.bundle> --all`. The default file name uses the `-all` suffix, for example `my-repo-all-20260617-143000.bundle`.
- `Git Bundle: Import Branch from Bundle`: selects a `.bundle`, lists the branches inside it when possible, and imports the selected branch. If the branch already exists locally, it runs `git pull <file.bundle> <branch>`. If it does not exist locally, it runs `git fetch <file.bundle> <branch>:<branch>`.
- `Git Bundle: Export Current Branch`: creates a bundle for the current branch in the shared folder.
- `Git Bundle: Clone from Bundle`: selects a `.bundle` from the shared folder, lists the branches inside it, and runs `git clone -b <branch> <file.bundle> <destination>`.
- `Git Bundle: Fetch and Merge Bundle`: selects a `.bundle`, runs `git fetch <file.bundle> <branch>`, and then prepares the correct branch before `git merge FETCH_HEAD`.
- `Git Bundle: Fetch Bundle Only`: only runs fetch, leaving `FETCH_HEAD` ready for manual use.
- `Git Bundle: Open Shared Folder`: opens the configured shared folder in the file manager.

## Configuration

Settings are stored in the editor `settings.json`:

```json
{
  "gitBundleTransport.sharedFolder": "/path/to/shared/folder",
  "gitBundleTransport.cloneDestinationFolder": "",
  "gitBundleTransport.bundleNameTemplate": "${repo}-${branch}-${date}-${time}.bundle",
  "gitBundleTransport.includeTagsOnExport": true
}
```

On the remote machine, set `gitBundleTransport.sharedFolder` to the local path where the shared folder is mounted.

## Install without packaging

Copy this folder to the editor extensions folder and restart the editor:

```bash
mkdir -p ~/.vscode/extensions
cp -R vscode-git-bundle-transport ~/.vscode/extensions/git-bundle-transport-0.1.0
```

For Cursor, the extensions folder is usually `~/.cursor/extensions`.

To install on a remote machine, move the `vscode-git-bundle-transport` folder through the shared folder, copy it to `~/.vscode/extensions/git-bundle-transport-0.1.0`, and restart the remote editor.

## Suggested workflow

1. On the remote machine, open the repository in the editor and click `Export current project state to a new bundle` for a full handoff, or `Export current branch to bundle` for a single branch.
2. On this machine, open the editor and click `Clone from bundle` if you do not have the repository yet, or `Import branch from bundle` if you want to bring one branch from the bundle.
3. Work normally, commit your changes, and click `Export current branch to bundle`.
4. On the remote machine, click `Import branch from bundle` or `Fetch bundle and merge`.

## Frontend and backend in the same window

VS Code and Cursor allow opening more than one folder in the same window with `File > Add Folder to Workspace`.

When frontend and backend folders are in the same workspace, the extension asks which repository to use before exporting or fetching a bundle. Exported bundles include the repository name in the file name, for example:

- `frontend-app-feature-branch-20260522-193330.bundle`
- `backend-api-feature-branch-20260522-193330.bundle`

When selecting a bundle, files that look like they belong to the chosen repository appear first in the list.

## When the current branch is different

If the bundle was generated from branch `fix-document-type-query`, but the open repository is on another branch, the extension asks what to do:

- switch to the bundle branch, if it already exists locally;
- create the bundle branch from `FETCH_HEAD`, if it does not exist locally;
- stay on the current branch and merge into it;
- cancel the merge.

In most cases, choose to switch to or create the bundle branch. Stay on the current branch only when you really want to bring those commits into another branch.

## Local changes during import

When using `Import Branch from Bundle` and the selected branch already exists locally, the extension protects uncommitted local changes before switching branches or pulling from the bundle:

1. It runs `git stash push -u`.
2. It switches to the target branch when needed.
3. It runs `git pull <file.bundle> <branch>`.
4. It runs `git stash apply`.
