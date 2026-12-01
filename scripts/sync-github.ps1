# Sync local OneHome changes to GitHub (Windows PowerShell)
# Target: https://github.com/thielnorman-git/OneHome
param(
  [string]$Message = "chore: sync OneHome updates",
  [string]$RemoteUrl = "https://github.com/thielnorman-git/OneHome.git"
)

$ErrorActionPreference = "Stop"

# Ensure git & gh are available in PATH (including WinGet MinGit)
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
  if (Test-Path "$env:ProgramFiles\GitHub CLI\gh.exe") {
    $env:Path = "$env:ProgramFiles\GitHub CLI;$env:Path"
  }
}
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  $minGit = (Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Git.MinGit*" -Recurse -Filter git.exe -ErrorAction SilentlyContinue | Where-Object { $_.FullName -like "*\cmd\git.exe" } | Select-Object -First 1)
  if ($minGit) {
    $env:Path = "$($minGit.DirectoryName);$env:Path"
  } elseif (Test-Path "$env:ProgramFiles\Git\cmd\git.exe") {
    $env:Path = "$env:ProgramFiles\Git\cmd;$env:Path"
  }
}

if (-not (Test-Path ".git")) {
  git init -b main
  git remote add origin $RemoteUrl
} elseif (-not (git remote)) {
  git remote add origin $RemoteUrl
}

git status -sb
git add -A
$diff = git diff --cached --stat
if (-not $diff) {
  Write-Host "Nothing to commit — workspace is clean." -ForegroundColor Yellow
  exit 0
}
git commit -m $Message
try { git pull --rebase origin main } catch { Write-Host "Initial push (remote main not created yet)." -ForegroundColor Cyan }
git push -u origin main
Write-Host "Synced cleanly to $RemoteUrl (main)." -ForegroundColor Green
