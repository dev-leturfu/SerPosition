# Publie SerPosition sur GitHub : dépôt privé dev-leturfu/SerPosition (sources + release).
# À lancer depuis PowerShell, dans le dossier du projet :  .\outils\publier-github.ps1
# Utilise votre GitHub CLI (gh) et votre protocole git habituel (SSH si « gh config get git_protocol » vaut ssh).
# Pas d'arrêt automatique : les commandes gh/git sont vérifiées par leur code de retour
# (Windows PowerShell 5.1 traite sinon leurs messages d'erreur attendus comme fatals).
$ErrorActionPreference = 'Continue'
Set-Location (Split-Path -Parent $PSScriptRoot)
$repo = 'dev-leturfu/SerPosition'
$version = (Get-Content extension\manifest.json -Raw | ConvertFrom-Json).version
$description = 'SerPosition : extension Chrome de suivi de positions Google dans votre navigateur (historique, SERP Time Machine, concurrents, alertes, Search Console, cannibalisation, rapports PDF). © LeTurfu'

if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { Write-Host 'GitHub CLI introuvable : installez-le (winget install GitHub.cli), puis lancez « gh auth login ».'; exit 1 }
gh auth status 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { Write-Host 'Connectez-vous d''abord : gh auth login'; exit 1 }

# 1. Dépôt privé (créé seulement s'il n'existe pas)
gh repo view $repo --json name 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) {
  gh repo create $repo --private --description $description
  if ($LASTEXITCODE -ne 0) { exit 1 }
} else { Write-Host "Le dépôt $repo existe déjà : il est réutilisé." }

# 2. Envoi des sources (SSH ou HTTPS selon votre configuration gh)
git remote get-url origin 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) {
  if ((gh config get git_protocol) -eq 'ssh') { git remote add origin "git@github.com:$repo.git" } else { git remote add origin "https://github.com/$repo.git" }
}
git pull --rebase origin main 2>&1 | Out-Null
git push -u origin main
if ($LASTEXITCODE -ne 0) { Write-Host 'Envoi refusé (voir le message ci-dessus).'; exit 1 }

# 3. Sujets du dépôt
gh repo edit $repo --add-topic chrome-extension,manifest-v3,javascript,seo,serp,rank-tracker,google-search-console,suivi-de-positions
if ($LASTEXITCODE -ne 0) { Write-Host 'Les sujets du dépôt n''ont pas pu être ajoutés (voir le message ci-dessus).' }
Write-Host ('Sujets : ' + ((gh repo view $repo --json repositoryTopics --jq '[.repositoryTopics[].name] | join(", ")') -join ''))

# 4. Release avec le zip de l'extension
$zip = "release-assets\v$version\SerPosition-$version.zip"
$notes = "release-assets\v$version\notes.md"
gh release view "v$version" --repo $repo 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) {
  gh release create "v$version" $zip --repo $repo --title "v$version" --notes-file $notes
} else { Write-Host "La release v$version existe déjà." }
gh release view "v$version" --repo $repo
Write-Host "Terminé : https://github.com/$repo"
