const vscode = require('vscode');
const fs = require('fs/promises');
const path = require('path');
const { spawn } = require('child_process');

let output;

function activate(context) {
  output = vscode.window.createOutputChannel('Git Bundle Transport');
  context.subscriptions.push(output);

  const panel = new GitBundlePanel(context.extensionUri);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('gitBundleTransport.panel', panel),
    vscode.commands.registerCommand('gitBundleTransport.openPanel', openPanel),
    vscode.commands.registerCommand('gitBundleTransport.cloneFromBundle', cloneFromBundle),
    vscode.commands.registerCommand('gitBundleTransport.exportCurrentBranch', exportCurrentBranch),
    vscode.commands.registerCommand('gitBundleTransport.exportAll', exportAll),
    vscode.commands.registerCommand('gitBundleTransport.importBranchFromBundle', importBranchFromBundle),
    vscode.commands.registerCommand('gitBundleTransport.fetchAndMergeBundle', fetchAndMergeBundle),
    vscode.commands.registerCommand('gitBundleTransport.fetchBundle', fetchBundle),
    vscode.commands.registerCommand('gitBundleTransport.openSharedFolder', openSharedFolder)
  );
}

function deactivate() {}

async function openPanel() {
  await vscode.commands.executeCommand('workbench.view.extension.gitBundleTransport');
}

class GitBundlePanel {
  constructor(extensionUri) {
    this.extensionUri = extensionUri;
  }

  resolveWebviewView(webviewView) {
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.extensionUri]
    };

    webviewView.webview.html = this.getHtml(webviewView.webview);
    webviewView.webview.onDidReceiveMessage(async (message) => {
      const command = message?.command;
      if (!command) {
        return;
      }

      await vscode.commands.executeCommand(command);
    });
  }

  getHtml(webview) {
    const nonce = getNonce();
    const sharedFolder = escapeHtml(getConfiguredSharedFolder() || 'Not configured');
    const workspaceFolder = escapeHtml(vscode.workspace.workspaceFolders?.[0]?.name || 'No folder open');

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    body {
      color: var(--vscode-foreground);
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      padding: 12px;
    }

    .meta {
      border: 1px solid var(--vscode-panel-border);
      border-radius: 6px;
      padding: 10px;
      margin-bottom: 12px;
      background: var(--vscode-sideBar-background);
    }

    .label {
      color: var(--vscode-descriptionForeground);
      font-size: 11px;
      text-transform: uppercase;
      margin-bottom: 3px;
    }

    .value {
      overflow-wrap: anywhere;
      margin-bottom: 8px;
    }

    .value:last-child {
      margin-bottom: 0;
    }

    button {
      width: 100%;
      min-height: 34px;
      margin: 0 0 8px;
      padding: 7px 9px;
      border: 1px solid var(--vscode-button-border, transparent);
      border-radius: 4px;
      color: var(--vscode-button-foreground);
      background: var(--vscode-button-background);
      cursor: pointer;
      text-align: left;
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
    }

    button:hover {
      background: var(--vscode-button-hoverBackground);
    }

    button.secondary {
      color: var(--vscode-button-secondaryForeground);
      background: var(--vscode-button-secondaryBackground);
    }

    button.secondary:hover {
      background: var(--vscode-button-secondaryHoverBackground);
    }
  </style>
</head>
<body>
  <div class="meta">
    <div class="label">Workspace</div>
    <div class="value">${workspaceFolder}</div>
    <div class="label">Shared folder</div>
    <div class="value">${sharedFolder}</div>
  </div>

  <button data-command="gitBundleTransport.exportAll">Export current project state to a new bundle</button>
  <button data-command="gitBundleTransport.importBranchFromBundle">Import branch from bundle</button>
  <button class="secondary" data-command="gitBundleTransport.exportCurrentBranch">Export current branch to bundle</button>
  <button class="secondary" data-command="gitBundleTransport.fetchAndMergeBundle">Fetch bundle and merge</button>
  <button class="secondary" data-command="gitBundleTransport.fetchBundle">Fetch bundle only</button>
  <button class="secondary" data-command="gitBundleTransport.cloneFromBundle">Clone from bundle</button>
  <button class="secondary" data-command="gitBundleTransport.openSharedFolder">Open shared folder</button>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    document.querySelectorAll('button[data-command]').forEach((button) => {
      button.addEventListener('click', () => {
        vscode.postMessage({ command: button.dataset.command });
      });
    });
  </script>
</body>
</html>`;
  }
}

async function cloneFromBundle() {
  const sharedFolder = await getSharedFolder();
  if (!sharedFolder) {
    return;
  }

  const bundlePath = await pickBundle(sharedFolder);
  if (!bundlePath) {
    return;
  }

  const heads = await listBundleHeads(bundlePath);
  const branchRef = await pickBranchRef(heads);
  if (!branchRef) {
    return;
  }

  const defaultRepoName = sanitizeName(path.basename(bundlePath, '.bundle'));
  const destinationFolder = await getCloneDestinationFolder(defaultRepoName);
  if (!destinationFolder) {
    return;
  }

  await fs.mkdir(path.dirname(destinationFolder), { recursive: true });

  const branchName = branchRef.replace(/^refs\/heads\//, '');
  await runGit(['clone', '-b', branchName, bundlePath, destinationFolder], process.cwd(), 'Cloning bundle');

  const open = await vscode.window.showInformationMessage(
    `Clone created at ${destinationFolder}.`,
    'Open folder'
  );
  if (open === 'Open folder') {
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(destinationFolder), false);
  }
}

async function exportCurrentBranch() {
  const repoFolder = await getWorkspaceFolder();
  if (!repoFolder) {
    return;
  }

  const branch = await getCurrentBranch(repoFolder);
  if (!branch) {
    vscode.window.showErrorMessage('Could not identify the current branch.');
    return;
  }

  const sharedFolder = await getSharedFolder();
  if (!sharedFolder) {
    return;
  }

  await fs.mkdir(sharedFolder, { recursive: true });

  const defaultName = makeBundleName(repoFolder, branch);
  const fileName = await vscode.window.showInputBox({
    title: 'Bundle name',
    value: defaultName,
    prompt: 'File that will be created in the shared folder.',
    validateInput: validateBundleFileName
  });
  if (!fileName) {
    return;
  }

  const target = path.join(sharedFolder, fileName);
  const includeTags = getConfig().get('includeTagsOnExport', true);
  const args = ['bundle', 'create', target, branch];
  if (includeTags) {
    args.push('--tags');
  }

  await runGit(args, repoFolder, 'Exporting bundle');
  vscode.window.showInformationMessage(`Bundle created: ${target}`);
}

async function exportAll() {
  const repoFolder = await getWorkspaceFolder();
  if (!repoFolder) {
    return;
  }

  const sharedFolder = await getSharedFolder();
  if (!sharedFolder) {
    return;
  }

  await fs.mkdir(sharedFolder, { recursive: true });

  const defaultName = makeBundleName(repoFolder, 'all');
  const fileName = await vscode.window.showInputBox({
    title: 'Full bundle name',
    value: defaultName,
    prompt: 'File that will be created in the shared folder with all refs.',
    validateInput: validateBundleFileName
  });
  if (!fileName) {
    return;
  }

  const target = path.join(sharedFolder, fileName);
  await runGit(['bundle', 'create', target, '--all'], repoFolder, 'Exporting full bundle');
  vscode.window.showInformationMessage(`Full bundle created: ${target}`);
}

async function importBranchFromBundle() {
  const repoFolder = await getWorkspaceFolder();
  if (!repoFolder) {
    return;
  }

  const sharedFolder = await getSharedFolder();
  if (!sharedFolder) {
    return;
  }

  const bundlePath = await pickBundle(sharedFolder, repoFolder);
  if (!bundlePath) {
    return;
  }

  const branchName = await pickBranchNameFromBundle(bundlePath);
  if (!branchName) {
    return;
  }

  const localBranchExists = await branchExists(repoFolder, branchName);
  if (localBranchExists) {
    let stashed = false;
    try {
      stashed = await stashWorktreeIfNeeded(repoFolder, `git-bundle-transport before importing ${branchName}`);
      const currentBranch = await getCurrentBranch(repoFolder);
      if (currentBranch !== branchName) {
        const selected = await vscode.window.showWarningMessage(
          `Branch ${branchName} already exists locally, but the current branch is ${currentBranch || '(unknown)'}. To import with pull, the extension needs to switch to ${branchName}.`,
          { modal: true },
          `Switch to ${branchName}`,
          'Cancel'
        );
        if (selected !== `Switch to ${branchName}`) {
          return;
        }

        await runGit(['checkout', branchName], repoFolder, `Switching to ${branchName}`);
      }

      await runGit(['pull', bundlePath, branchName], repoFolder, `Importing branch ${branchName}`);
      vscode.window.showInformationMessage(`Branch ${branchName} imported with pull from bundle.`);
    } finally {
      if (stashed) {
        await runGit(['stash', 'apply'], repoFolder, 'Applying stash');
      }
    }
    return;
  }

  await runGit(['fetch', bundlePath, `${branchName}:${branchName}`], repoFolder, `Importing branch ${branchName}`);
  vscode.window.showInformationMessage(`Branch ${branchName} imported from bundle.`);
}

async function fetchAndMergeBundle() {
  await fetchBundle({ merge: true });
}

async function fetchBundle(options = { merge: false }) {
  const repoFolder = await getWorkspaceFolder();
  if (!repoFolder) {
    return;
  }

  const sharedFolder = await getSharedFolder();
  if (!sharedFolder) {
    return;
  }

  const bundlePath = await pickBundle(sharedFolder, repoFolder);
  if (!bundlePath) {
    return;
  }

  const heads = await listBundleHeads(bundlePath);
  const branchRef = await pickBranchRef(heads);
  if (!branchRef) {
    return;
  }

  await runGit(['fetch', bundlePath, branchRef], repoFolder, 'Fetching bundle');
  if (options.merge) {
    const mergePreparation = await prepareBranchForMerge(repoFolder, branchRef);
    if (mergePreparation === 'cancel') {
      vscode.window.showInformationMessage('Bundle fetched. Merge canceled; FETCH_HEAD is still available.');
      return;
    }

    if (mergePreparation === 'branch-created') {
      return;
    }

    await runGit(['merge', 'FETCH_HEAD'], repoFolder, 'Merging FETCH_HEAD');
    vscode.window.showInformationMessage('Bundle fetched and merge applied successfully.');
  } else {
    vscode.window.showInformationMessage('Bundle fetched successfully. FETCH_HEAD is ready for merge or checkout.');
  }
}

async function openSharedFolder() {
  const sharedFolder = await getSharedFolder();
  if (!sharedFolder) {
    return;
  }

  await fs.mkdir(sharedFolder, { recursive: true });
  await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(sharedFolder));
}

function getConfig() {
  return vscode.workspace.getConfiguration('gitBundleTransport');
}

function getConfiguredSharedFolder() {
  return getConfig().get('sharedFolder', '');
}

async function getSharedFolder() {
  const sharedFolder = getConfiguredSharedFolder().trim();
  if (sharedFolder) {
    return sharedFolder;
  }

  const selected = await vscode.window.showOpenDialog({
    title: 'Select the shared folder',
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false
  });
  return selected?.[0]?.fsPath;
}

async function getWorkspaceFolder() {
  const folders = vscode.workspace.workspaceFolders || [];
  if (folders.length === 0) {
    vscode.window.showErrorMessage('Open a Git folder in VS Code before running this command.');
    return undefined;
  }

  if (folders.length === 1) {
    return folders[0].uri.fsPath;
  }

  const selected = await vscode.window.showQuickPick(
    folders.map((folder) => ({
      label: folder.name,
      description: folder.uri.fsPath,
      folder
    })),
    {
      title: 'Select the Git repository',
      placeHolder: 'The extension will run git fetch/merge/export in this folder.'
    }
  );

  return selected?.folder.uri.fsPath;
}

async function pickBundle(sharedFolder, repoFolder) {
  try {
    await fs.mkdir(sharedFolder, { recursive: true });
    const files = await fs.readdir(sharedFolder, { withFileTypes: true });
    const repoName = repoFolder ? sanitizeName(path.basename(repoFolder)) : undefined;
    const bundles = files
      .filter((entry) => entry.isFile() && entry.name.endsWith('.bundle'))
      .map((entry) => ({
        label: entry.name,
        description: getBundleDescription(entry.name, repoName, sharedFolder),
        sortPrefix: repoName && entry.name.startsWith(`${repoName}-`) ? '0' : '1',
        path: path.join(sharedFolder, entry.name)
      }))
      .sort((a, b) => `${a.sortPrefix}${a.label}`.localeCompare(`${b.sortPrefix}${b.label}`));

    if (bundles.length === 0) {
      vscode.window.showWarningMessage(`No .bundle file found in ${sharedFolder}.`);
      return undefined;
    }

    const selected = await vscode.window.showQuickPick(bundles, {
      title: 'Select the .bundle file',
      placeHolder: sharedFolder
    });
    return selected?.path;
  } catch (error) {
    vscode.window.showErrorMessage(`Could not access ${sharedFolder}: ${error.message}`);
    return undefined;
  }
}

function getBundleDescription(fileName, repoName, sharedFolder) {
  if (!repoName) {
    return sharedFolder;
  }

  return fileName.startsWith(`${repoName}-`)
    ? `Same project: ${repoName}`
    : sharedFolder;
}

async function listBundleHeads(bundlePath) {
  const result = await runGit(['bundle', 'list-heads', bundlePath], process.cwd(), 'Reading bundle refs', {
    silentSuccess: true
  });

  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [sha, ref] = line.split(/\s+/, 2);
      return { sha, ref };
    })
    .filter((head) => head.ref);
}

async function pickBranchRef(heads) {
  const branches = heads.filter((head) => head.ref.startsWith('refs/heads/'));
  if (branches.length === 0) {
    vscode.window.showErrorMessage('The bundle does not contain branch refs.');
    return undefined;
  }

  if (branches.length === 1) {
    return branches[0].ref;
  }

  const selected = await vscode.window.showQuickPick(
    branches.map((head) => ({
      label: head.ref.replace(/^refs\/heads\//, ''),
      description: head.sha.slice(0, 12),
      ref: head.ref
    })),
    { title: 'Select the bundle branch' }
  );
  return selected?.ref;
}

async function pickBranchNameFromBundle(bundlePath) {
  try {
    const heads = await listBundleHeads(bundlePath);
    const branchRef = await pickBranchRef(heads);
    return branchRef?.replace(/^refs\/heads\//, '');
  } catch (error) {
    vscode.window.showWarningMessage('Could not list the bundle branches. Enter the branch name manually.');
  }

  return vscode.window.showInputBox({
    title: 'Bundle branch name',
    prompt: 'Enter the exact branch name that will be imported from the bundle.',
    validateInput(value) {
      return value.trim() ? undefined : 'Enter the branch name.';
    }
  }).then((value) => value?.trim());
}

async function getCloneDestinationFolder(defaultRepoName) {
  const configured = getConfig().get('cloneDestinationFolder', '');
  if (configured.trim()) {
    const destination = await vscode.window.showInputBox({
      title: 'Clone destination',
      value: path.join(configured, defaultRepoName),
      prompt: 'Folder where the repository will be cloned.'
    });
    return destination?.trim();
  }

  const selected = await vscode.window.showOpenDialog({
    title: 'Select the folder where the clone will be created',
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false
  });
  if (!selected?.[0]) {
    return undefined;
  }

  const repoName = await vscode.window.showInputBox({
    title: 'Clone folder name',
    value: defaultRepoName,
    prompt: 'The folder will be created inside the selected destination.',
    validateInput(value) {
      return value.trim() ? undefined : 'Enter a folder name.';
    }
  });
  return repoName ? path.join(selected[0].fsPath, sanitizeName(repoName)) : undefined;
}

function getCurrentBranch(cwd) {
  return runGit(['branch', '--show-current'], cwd, 'Identifying current branch', { silentSuccess: true })
    .then((result) => result.stdout.trim());
}

async function prepareBranchForMerge(repoFolder, branchRef) {
  const bundleBranch = branchRef.replace(/^refs\/heads\//, '');
  const currentBranch = await getCurrentBranch(repoFolder);

  if (currentBranch === bundleBranch) {
    return 'merge';
  }

  const localBranchExists = await branchExists(repoFolder, bundleBranch);
  const choices = [];
  if (localBranchExists) {
    choices.push({
      label: `Switch to ${bundleBranch} and merge`,
      action: 'checkout'
    });
  } else {
    choices.push({
      label: `Create ${bundleBranch} from FETCH_HEAD`,
      action: 'create'
    });
  }
  choices.push({
    label: `Stay on current branch: ${currentBranch || '(unknown)'}`,
    action: 'current'
  });
  choices.push({
    label: 'Cancel merge',
    action: 'cancel'
  });

  const selected = await vscode.window.showQuickPick(choices, {
    title: 'The bundle branch is different from the current branch',
    placeHolder: `Bundle: ${bundleBranch} | Current: ${currentBranch || '(unknown)'}`
  });

  if (!selected || selected.action === 'cancel') {
    return 'cancel';
  }

  if (selected.action === 'checkout') {
    const ready = await ensureWorktreeReadyForCheckout(repoFolder);
    if (!ready) {
      return 'cancel';
    }
    await runGit(['checkout', bundleBranch], repoFolder, `Switching to ${bundleBranch}`);
  }

  if (selected.action === 'create') {
    const ready = await ensureWorktreeReadyForCheckout(repoFolder);
    if (!ready) {
      return 'cancel';
    }
    await runGit(['checkout', '-b', bundleBranch, 'FETCH_HEAD'], repoFolder, `Creating ${bundleBranch}`);
    vscode.window.showInformationMessage(`Branch ${bundleBranch} created from the bundle. It already contains the fetched commits.`);
    return 'branch-created';
  }

  return 'merge';
}

async function ensureWorktreeReadyForCheckout(repoFolder) {
  const status = await runGit(['status', '--porcelain'], repoFolder, 'Checking local changes', {
    silentSuccess: true
  });

  if (!status.stdout.trim()) {
    return true;
  }

  const selected = await vscode.window.showWarningMessage(
    'There are uncommitted local changes. To switch/create a branch without losing anything, stash them first.',
    { modal: true },
    'Stash and continue',
    'Cancel'
  );

  if (selected !== 'Stash and continue') {
    return false;
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  await runGit(
    ['stash', 'push', '-u', '-m', `git-bundle-transport before switching branch ${timestamp}`],
    repoFolder,
    'Stashing changes'
  );
  return true;
}

async function stashWorktreeIfNeeded(repoFolder, message) {
  const status = await runGit(['status', '--porcelain'], repoFolder, 'Checking local changes', {
    silentSuccess: true
  });

  if (!status.stdout.trim()) {
    return false;
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  await runGit(
    ['stash', 'push', '-u', '-m', `${message} ${timestamp}`],
    repoFolder,
    'Stashing changes'
  );
  return true;
}

async function branchExists(repoFolder, branch) {
  try {
    await runGit(['rev-parse', '--verify', `refs/heads/${branch}`], repoFolder, 'Checking local branch', {
      silentSuccess: true
    });
    return true;
  } catch (error) {
    return false;
  }
}

function makeBundleName(repoFolder, branch) {
  const repo = sanitizeName(path.basename(repoFolder));
  const now = new Date();
  const values = {
    repo,
    branch: sanitizeName(branch),
    date: now.toISOString().slice(0, 10).replace(/-/g, ''),
    time: now.toTimeString().slice(0, 8).replace(/:/g, '')
  };

  return getConfig().get('bundleNameTemplate', '${repo}-${branch}-${date}-${time}.bundle')
    .replace(/\$\{repo\}/g, values.repo)
    .replace(/\$\{branch\}/g, values.branch)
    .replace(/\$\{date\}/g, values.date)
    .replace(/\$\{time\}/g, values.time);
}

function validateBundleFileName(value) {
  if (!value.trim()) {
    return 'Enter a file name.';
  }
  if (!value.endsWith('.bundle')) {
    return 'The file must end with .bundle.';
  }
  if (value.includes('/') || value.includes('\\')) {
    return 'Enter only the file name, without a path.';
  }
  return undefined;
}

function sanitizeName(value) {
  return value.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'repo';
}

function runGit(args, cwd, label, options = {}) {
  output.appendLine(`\n$ git ${args.map(quoteArg).join(' ')}`);

  return new Promise((resolve, reject) => {
    const child = spawn('git', args, { cwd });
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      const text = chunk.toString();
      stdout += text;
      output.append(text);
    });

    child.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      stderr += text;
      output.append(text);
    });

    child.on('error', (error) => {
      vscode.window.showErrorMessage(`${label} failed: ${error.message}`);
      reject(error);
    });

    child.on('close', (code) => {
      if (code === 0) {
        if (!options.silentSuccess) {
          output.show(true);
        }
        resolve({ stdout, stderr });
        return;
      }

      output.show(true);
      const message = stderr.trim() || stdout.trim() || `git exited with code ${code}`;
      vscode.window.showErrorMessage(`${label} failed: ${message}`);
      reject(new Error(message));
    });
  });
}

function quoteArg(value) {
  return /\s/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getNonce() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let nonce = '';
  for (let i = 0; i < 32; i += 1) {
    nonce += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return nonce;
}

module.exports = {
  activate,
  deactivate
};
