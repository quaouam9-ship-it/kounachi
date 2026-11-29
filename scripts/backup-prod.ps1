<#
  Sauvegarde de la base Kounachi · كناشي (Supabase) — plan gratuit sans sauvegarde restaurable.

  Usage (depuis la racine du projet) :
    powershell -ExecutionPolicy Bypass -File scripts/backup-prod.ps1 -Setup   # enregistre le mot de passe (une fois)
    powershell -ExecutionPolicy Bypass -File scripts/backup-prod.ps1          # sauvegarde la production
    powershell -ExecutionPolicy Bypass -File scripts/backup-prod.ps1 -Local   # essai sur la base locale
    powershell -ExecutionPolicy Bypass -File scripts/backup-prod.ps1 -Schedule  # tâche hebdomadaire (dimanche 20 h)

  - Le mot de passe de la base n'est jamais écrit en clair : il est chiffré par Windows (DPAPI,
    lisible seulement par CET utilisateur sur CET ordinateur) dans %LOCALAPPDATA%\Kounachi.
  - Chaque sauvegarde = schema.sql + data.sql + LISEZMOI.txt, compressés dans un .zip daté,
    dans Documents\Kounachi-sauvegardes (hors du dépôt Git). Les 12 plus récentes sont gardées.
  - Données éphémères exclues (sessions, jetons temporaires, journaux d'auth, compteurs de débit).
  - Nécessite Docker Desktop démarré (la CLI Supabase exécute pg_dump dans un conteneur).
  - Les sauvegardes contiennent des données personnelles et financières : ne pas les partager.
#>
param(
  [switch]$Setup,
  [switch]$Schedule,
  [switch]$Local,
  [string]$Destination = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Kounachi-sauvegardes'),
  [int]$Keep = 12
)
$ErrorActionPreference = 'Stop'

$projectRef = 'vooiwlcdlrgqkkuoueic'
$poolerHost = 'aws-0-eu-west-1.pooler.supabase.com'
$secretDir  = Join-Path $env:LOCALAPPDATA 'Kounachi'
$secretFile = Join-Path $secretDir 'db-password.xml'
$repoRoot   = Split-Path -Parent $PSScriptRoot
$exclude    = @(
  'auth.audit_log_entries', 'auth.sessions', 'auth.refresh_tokens', 'auth.mfa_amr_claims',
  'auth.mfa_challenges', 'auth.flow_state', 'auth.one_time_tokens', 'private.bank_ingest_hits'
) -join ','

New-Item -ItemType Directory -Force $Destination | Out-Null
$logFile = Join-Path $Destination 'journal.txt'
# Commande native : ses messages sur stderr ne doivent pas être pris pour des erreurs
# (Windows PowerShell 5.1) ; seul le code de sortie compte. Sortie jamais affichée
# (elle pourrait contenir l'adresse de connexion).
function Invoke-Quiet([scriptblock]$cmd) {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { & $cmd 2>&1 | Out-Null; return $LASTEXITCODE } finally { $ErrorActionPreference = $prev }
}
function Write-Log([string]$msg) {
  $line = '{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $msg
  Add-Content -Path $logFile -Value $line -Encoding UTF8
  Write-Host $line
}

if ($Setup) {
  New-Item -ItemType Directory -Force $secretDir | Out-Null
  $pw = Read-Host 'Mot de passe de la base Supabase (rien ne s''affiche)' -AsSecureString
  if ($pw.Length -lt 8) { Write-Host 'Mot de passe vide ou trop court : rien n''a été enregistré. Recopiez-le puis recommencez.' -ForegroundColor Red; exit 1 }
  $pw | Export-Clixml -Path $secretFile
  Write-Host "Longueur saisie : $($pw.Length) caractères."
  Write-Host "Mot de passe chiffré enregistré pour cet utilisateur Windows uniquement : $secretFile"
  exit 0
}

if ($Schedule) {
  # Tâche de l'utilisateur courant, sans droits administrateur, uniquement quand la
  # session est ouverte (le mot de passe chiffré DPAPI n'est lisible que par lui).
  $taskArgs = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`""
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $taskArgs -WorkingDirectory $repoRoot
  $trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At '20:00'
  # PC portable : par défaut Windows ne lance rien sur batterie (la tâche reste « en
  # file d'attente ») ; une sauvegarde dure moins d'une minute.
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Hours 1)
  Register-ScheduledTask -TaskName 'Kounachi - sauvegarde' -Action $action -Trigger $trigger -Settings $settings `
    -Description 'Sauvegarde hebdomadaire de la base Kounachi (scripts/backup-prod.ps1). Journal : Documents\Kounachi-sauvegardes\journal.txt' -Force | Out-Null
  Write-Host 'Tâche « Kounachi - sauvegarde » créée : chaque dimanche à 20 h (ou au prochain démarrage si le PC était éteint).'
  exit 0
}

try {
  if ((Invoke-Quiet { docker info --format '{{.ServerVersion}}' }) -ne 0) { throw 'Docker Desktop n''est pas démarré : lancez-le puis recommencez.' }

  $target = @()
  if (-not $Local) {
    if (-not (Test-Path $secretFile)) { throw 'Mot de passe absent : lancez d''abord le script avec -Setup.' }
    $sec = Import-Clixml -Path $secretFile
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
    $url = 'postgresql://postgres.{0}:{1}@{2}:5432/postgres' -f $projectRef, [Uri]::EscapeDataString($plain), $poolerHost
    $target = @("--remote=$url")
  }

  $stamp = Get-Date -Format 'yyyy-MM-dd_HHmm'
  $label = if ($Local) { 'local' } else { 'production' }
  $work = Join-Path $Destination "kounachi_${label}_$stamp"
  New-Item -ItemType Directory -Force $work | Out-Null

  Push-Location $repoRoot
  try {
    $schemaFile = Join-Path $work 'schema.sql'; $dataFile = Join-Path $work 'data.sql'
    if ((Invoke-Quiet { npx --no-install supabase db dump @target -f $schemaFile }) -ne 0) {
      throw 'Échec de la sauvegarde du schéma (mot de passe, réseau ou Docker).'
    }
    if ((Invoke-Quiet { npx --no-install supabase db dump @target --data-only --use-copy -x $exclude -f $dataFile }) -ne 0) { throw 'Échec de la sauvegarde des données (mot de passe, réseau ou Docker).' }
  } finally { Pop-Location; $plain = $null; $url = $null; $target = $null }

  # Contrôles : fichiers non vides et tables essentielles présentes.
  $data = Get-Content -Raw -Encoding UTF8 (Join-Path $work 'data.sql')
  foreach ($t in 'auth"."users', 'auth"."mfa_factors', 'public"."accounts', 'public"."transactions', 'public"."debts') {
    if ($data -notmatch [regex]::Escape("COPY `"$t`"")) { throw "Sauvegarde incomplète : table $($t -replace '"','') absente." }
  }
  $schemaSize = (Get-Item (Join-Path $work 'schema.sql')).Length
  if ($schemaSize -lt 10000) { throw 'Sauvegarde incomplète : schéma trop court.' }

  # Nombre de lignes par table (pour le LISEZMOI et le journal).
  $counts = [ordered]@{}
  $current = $null; $n = 0
  foreach ($line in $data -split "`n") {
    if ($line -match '^COPY "([^"]+)"\."([^"]+)"') { $current = "$($Matches[1]).$($Matches[2])"; $n = 0; continue }
    if ($current) {
      if ($line -eq '\.' -or $line -eq "\.`r") { $counts[$current] = $n; $current = $null } else { $n++ }
    }
  }
  $users = [int]$counts['auth.users']; $tx = [int]$counts['public.transactions']

  @"
Sauvegarde Kounachi · كناشي ($label) du $(Get-Date -Format 'dd/MM/yyyy HH:mm')
Projet Supabase : $projectRef

Contenu :
  schema.sql  structure (pour contrôle ; la structure officielle = supabase/deploy/production_setup.sql)
  data.sql    données (comptes, double authentification, toutes les tables Kounachi)

Lignes par table :
$(($counts.GetEnumerator() | Where-Object { $_.Value -gt 0 } | ForEach-Object { '  {0,-40} {1}' -f $_.Key, $_.Value }) -join "`r`n")

Restauration : voir docs/deploiement.md, section « Sauvegardes ».
ATTENTION : contient des données personnelles et financières. Ne pas partager.
"@ | Set-Content -Path (Join-Path $work 'LISEZMOI.txt') -Encoding UTF8

  $zip = "$work.zip"
  Compress-Archive -Path (Join-Path $work '*') -DestinationPath $zip -Force
  Remove-Item -Recurse -Force $work
  $sizeKo = [math]::Round((Get-Item $zip).Length / 1KB)
  Write-Log "OK  $label : $(Split-Path -Leaf $zip) ($sizeKo Ko, $users compte(s), $tx opération(s))"

  # Rotation : on garde les $Keep plus récentes de ce type.
  Get-ChildItem $Destination -Filter "kounachi_${label}_*.zip" | Sort-Object Name -Descending |
    Select-Object -Skip $Keep | ForEach-Object { Remove-Item $_.FullName; Write-Log "    ancienne sauvegarde supprimée : $($_.Name)" }
  exit 0
} catch {
  Write-Log "ÉCHEC : $($_.Exception.Message)"
  if ($work -and (Test-Path $work)) { Remove-Item -Recurse -Force $work }
  exit 1
}
