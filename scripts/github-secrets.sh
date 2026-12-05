#!/usr/bin/env bash
# The GitHub environments and secrets of the member app's workflows (.github/workflows/member-prova.yml and
# member-release.yml; ADR 0016; docs/plan-expo-cloud.md › What the user does, 3). The user runs it from the repo
# root, with their own gh login (a repo admin):
#
#   ! scripts/github-secrets.sh
#
# - member-prova: deployments from main only, no reviewer. The preview set: the prova upload keystore, the distribution
#   certificate and prova's App Store profile, the App Store Connect key, the Play key, google-services.json, the prova
#   update server's publish token, the preview update signing key, and EXPO_TOKEN while .secrets/expo-token exists
#   (the legacy EAS publish, until the cut on 28 Dec; without it the workflow skips that publish).
# - member-release: deployments from main and `v*` tags, with the gh user as the required reviewer. The production
#   set, with no update signing key: production updates are signed on the laptop only.
#
# Every value comes from .secrets/ or ~/.appstoreconnect/, and every file is checked before anything changes. It
# prints names, never values, and hands values to gh on standard input, never as arguments. Rerun it after rotating
# any of them: it overwrites.
set -euo pipefail

cd "$(dirname "$0")/.."

ASC_KEY_ID=3JV8WF5B4S
ASC_PRIVATE_KEY_FILE="$HOME/.appstoreconnect/private_keys/AuthKey_$ASC_KEY_ID.p8"
ASC_ISSUER_FILE=.secrets/asc-issuer-id
DIST_CERT=.secrets/ios/dist-cert-7FBB50C97F1A0B7AEB203E7EB098363E
PROFILES=.secrets/ios/profiles
PLAY_SERVICE_ACCOUNT_FILE=.secrets/play-service-account.json
GOOGLE_SERVICES_FILE=.secrets/google-services.json
EXPO_TOKEN_FILE=.secrets/expo-token

# Prova: the `preview` variant on both platforms.
PROVA_KEYSTORE=.secrets/android/org.barrakudesbegur.comandes.preview
PROVA_PROFILE="$PROFILES/org.barrakudesbegur.comandes.preview.app_store.mobileprovision"
PROVA_UPDATES=.secrets/updates/preview

# Production: Android's `production`, and iOS's `production-personal` (the personal Apple account's app).
RELEASE_KEYSTORE=.secrets/android/org.barrakudesbegur.comandes
RELEASE_PROFILE="$PROFILES/org.barrakudesbegur.comandes.personal.app_store.mobileprovision"
RELEASE_UPDATES=.secrets/updates/production

die() {
  printf 'github-secrets: %s\n' "$*" >&2
  exit 1
}

# Checks ------------------------------------------------------------------------------------------------------------

command -v gh > /dev/null || die 'gh is not installed (brew install gh).'
command -v node > /dev/null || die 'node is not installed (the repo uses Node 26, .nvmrc).'
gh auth status > /dev/null 2>&1 || die 'gh is not logged in: run gh auth login.'

# Every file must exist and hold something. Lists each one missing, then stops before changing anything.
missing=0
for file in \
  "$ASC_PRIVATE_KEY_FILE" "$ASC_ISSUER_FILE" "$DIST_CERT.p12" "$DIST_CERT.json" \
  "$PLAY_SERVICE_ACCOUNT_FILE" "$GOOGLE_SERVICES_FILE" \
  "$PROVA_KEYSTORE.jks" "$PROVA_KEYSTORE.json" "$PROVA_PROFILE" \
  "$PROVA_UPDATES/publish-token" "$PROVA_UPDATES/private-key.pem" \
  "$RELEASE_KEYSTORE.jks" "$RELEASE_KEYSTORE.json" "$RELEASE_PROFILE" \
  "$RELEASE_UPDATES/publish-token"; do
  if [ ! -s "$file" ]; then
    printf 'Missing or empty: %s\n' "$file" >&2
    missing=1
  fi
done
[ "$missing" -eq 0 ] || die 'Nothing was changed.'

# `json_field <file> <field>`: one non-empty string field of a JSON object, on standard output.
# `json_field <file>`: only checks that the file is a JSON object.
# Its errors never quote the file, which holds secrets (JSON.parse's own message would).
json_field() {
  # shellcheck disable=SC2016 # JavaScript, not shell: its ${…} are template literals.
  node -e '
    const [file, field] = process.argv.slice(1);
    let data;
    try {
      data = JSON.parse(require("node:fs").readFileSync(file, "utf8"));
    } catch {
      data = undefined;
    }
    if (typeof data !== "object" || data === null) {
      console.error(`github-secrets: ${file} is not a JSON object.`);
      process.exit(1);
    }
    if (field === undefined) process.exit(0);
    const value = data[field];
    if (typeof value !== "string" || value === "") {
      console.error(`github-secrets: ${file} has no ${field}.`);
      process.exit(1);
    }
    process.stdout.write(value);
  ' "$@"
}

for file in "$PLAY_SERVICE_ACCOUNT_FILE" "$GOOGLE_SERVICES_FILE" "$DIST_CERT.json" "$PROVA_KEYSTORE.json" \
  "$RELEASE_KEYSTORE.json"; do
  json_field "$file" || die 'Nothing was changed.'
done

repo=$(gh repo view --json nameWithOwner --jq .nameWithOwner)
read -r reviewer_login reviewer_id < <(gh api user --jq '"\(.login) \(.id)"')
[[ "$reviewer_id" =~ ^[0-9]+$ ]] || die 'gh api user gave no numeric user id.'

# Environments ------------------------------------------------------------------------------------------------------

# Creates or updates an environment (PUT is both). $2 is its JSON body.
put_environment() {
  gh api --method PUT "repos/$repo/environments/$1" --input - > /dev/null <<< "$2"
}

# Makes the environment's deployment policies exactly the given `type:name` pairs (type `branch` or `tag`).
set_deployment_policies() {
  local environment=$1 path existing id spec want wanted
  shift
  path="repos/$repo/environments/$environment/deployment-branch-policies"
  existing=$(gh api --paginate "$path" --jq '.branch_policies[] | "\(.id) \(.type // "branch"):\(.name)"')
  while read -r id spec; do
    [ -n "$id" ] || continue
    wanted=0
    for want in "$@"; do [ "$spec" = "$want" ] && wanted=1; done
    if [ "$wanted" -eq 0 ]; then
      gh api --method DELETE "$path/$id" > /dev/null
      printf '  removed %s\n' "$spec"
    fi
  done <<< "$existing"
  for spec in "$@"; do
    if ! grep -qxF "$spec" < <(printf '%s\n' "$existing" | cut -s -d ' ' -f 2-); then
      gh api --method POST "$path" -f "name=${spec#*:}" -f "type=${spec%%:*}" > /dev/null
    fi
    printf '  deploys from %s %s\n' "${spec%%:*}" "${spec#*:}"
  done
}

echo "$repo › environment member-prova (no reviewer)"
put_environment member-prova '{
  "wait_timer": 0,
  "prevent_self_review": false,
  "reviewers": [],
  "deployment_branch_policy": { "protected_branches": false, "custom_branch_policies": true }
}'
set_deployment_policies member-prova branch:main

echo "$repo › environment member-release (reviewer: $reviewer_login)"
put_environment member-release "{
  \"wait_timer\": 0,
  \"prevent_self_review\": false,
  \"reviewers\": [{ \"type\": \"User\", \"id\": $reviewer_id }],
  \"deployment_branch_policy\": { \"protected_branches\": false, \"custom_branch_policies\": true }
}"
set_deployment_policies member-release branch:main 'tag:v*'

# Secrets -----------------------------------------------------------------------------------------------------------

# One environment secret, its value on standard input. gh drops a trailing newline.
put_secret() {
  gh secret set "$2" --env "$1" --repo "$repo" > /dev/null
  printf '  %s\n' "$2"
}

put_value() {
  [ -n "$3" ] || die "$2 would be empty, so it stopped there."
  printf '%s' "$3" | put_secret "$1" "$2"
}

put_file() {
  local value
  value=$(< "$3")
  put_value "$1" "$2" "$value"
}

put_base64() {
  local value
  value=$(base64 < "$3" | tr -d '\n')
  put_value "$1" "$2" "$value"
}

put_field() {
  local value
  value=$(json_field "$3" "$4")
  put_value "$1" "$2" "$value"
}

# What both environments get: Apple's keys, the Play key and Firebase's config.
put_shared() {
  local issuer
  issuer=$(tr -d '[:space:]' < "$ASC_ISSUER_FILE")
  put_value "$1" ASC_KEY_ID "$ASC_KEY_ID"
  put_value "$1" ASC_ISSUER_ID "$issuer"
  put_file "$1" ASC_PRIVATE_KEY "$ASC_PRIVATE_KEY_FILE"
  put_base64 "$1" IOS_DIST_P12_BASE64 "$DIST_CERT.p12"
  put_field "$1" IOS_DIST_P12_PASSWORD "$DIST_CERT.json" p12Password
  put_file "$1" PLAY_SERVICE_ACCOUNT "$PLAY_SERVICE_ACCOUNT_FILE"
  put_base64 "$1" GOOGLE_SERVICES_JSON_BASE64 "$GOOGLE_SERVICES_FILE"
}

# One app's upload keystore: the .jks and the passwords and alias beside it.
put_keystore() {
  put_base64 "$1" ANDROID_KEYSTORE_BASE64 "$2.jks"
  put_field "$1" ANDROID_KEYSTORE_PASSWORD "$2.json" keystorePassword
  put_field "$1" ANDROID_KEY_ALIAS "$2.json" keyAlias
  put_field "$1" ANDROID_KEY_PASSWORD "$2.json" keyPassword
}

echo 'member-prova secrets:'
put_shared member-prova
put_keystore member-prova "$PROVA_KEYSTORE"
put_base64 member-prova IOS_PROFILE_BASE64 "$PROVA_PROFILE"
put_file member-prova UPDATES_PUBLISH_TOKEN "$PROVA_UPDATES/publish-token"
put_file member-prova UPDATES_SIGNING_KEY "$PROVA_UPDATES/private-key.pem"
if [ -s "$EXPO_TOKEN_FILE" ]; then
  put_file member-prova EXPO_TOKEN "$EXPO_TOKEN_FILE"
else
  echo "  (EXPO_TOKEN skipped: no $EXPO_TOKEN_FILE, so prova skips the legacy EAS publish)"
fi

echo 'member-release secrets:'
put_shared member-release
put_keystore member-release "$RELEASE_KEYSTORE"
put_base64 member-release IOS_PROFILE_BASE64 "$RELEASE_PROFILE"
put_file member-release UPDATES_PUBLISH_TOKEN "$RELEASE_UPDATES/publish-token"
# The production update signing key never leaves the laptop: remove it if it was ever set here.
if gh secret list --env member-release --repo "$repo" --json name --jq '.[].name' | grep -qx UPDATES_SIGNING_KEY; then
  gh secret delete UPDATES_SIGNING_KEY --env member-release --repo "$repo" > /dev/null
  echo '  removed UPDATES_SIGNING_KEY'
fi

echo 'Done. Pushes to main run member-prova; a v* tag (or Run workflow on main) runs member-release, after your review.'
