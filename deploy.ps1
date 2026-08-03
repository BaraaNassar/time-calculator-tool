param(
  [string]$RepoName = "time-calculator-tool",
  [ValidateSet("public", "private")]
  [string]$Visibility = "public"
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

function Require-Command([string]$Name, [string]$InstallHint) {
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Required command '$Name' is not installed. $InstallHint"
  }
}

Require-Command "git" "Install Git, then run this script again."
Require-Command "gh" "Install GitHub CLI, then sign in with: gh auth login"
Require-Command "netlify" "Install Netlify CLI, then sign in with: netlify login"

gh auth status | Out-Null
netlify status | Out-Null

$ProjectPath = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $ProjectPath

if (-not (Test-Path -LiteralPath ".git")) {
  git init -b main
}

git add .gitignore .env.example index.html css js netlify README.md deploy.ps1 netlify.toml
$PendingChanges = git status --porcelain
if ($PendingChanges) {
  git commit -m "Build time calculator tool"
}

$GitHubOwner = gh api user --jq .login
$RepoFullName = "$GitHubOwner/$RepoName"
$RepoExists = $true
gh repo view $RepoFullName *> $null
if ($LASTEXITCODE -ne 0) { $RepoExists = $false }

if (-not $RepoExists) {
  $VisibilityFlag = "--$Visibility"
  gh repo create $RepoName $VisibilityFlag --source . --remote origin --push
} else {
  $ExpectedRemote = "https://github.com/$RepoFullName.git"
  $RemoteNames = git remote
  if ($RemoteNames -notcontains "origin") {
    git remote add origin $ExpectedRemote
  }
  git branch -M main
  git push -u origin main
}

if (-not (Test-Path -LiteralPath ".netlify/state.json")) {
  Write-Host "On first run, Netlify will ask for a team, site name, and GitHub authorization." -ForegroundColor Cyan
  netlify init --git-remote-name origin
}

netlify deploy --prod --dir . --no-build
Write-Host "Repository push and production deployment completed successfully." -ForegroundColor Green
