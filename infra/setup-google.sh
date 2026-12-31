#!/usr/bin/env bash
# Sets up Google Cloud for two42 from your own computer: a project, a private
# bucket for the state, and the Google Maps key. See infra/README.md.
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: infra/setup-google.sh --dir DIR --name-prefix PREFIX [options]

  --dir DIR              Your own private folder for the configuration, outside this repository
  --name-prefix PREFIX   Starts every name, as environment-app, such as prod-mychurch

  --project-id ID        Google Cloud project ID. It can never be changed. Default: PREFIX
  --state-bucket NAME    Bucket for the state. Default: PREFIX-tofu-state
  --billing-account ID   Required for a new project (gcloud billing accounts list)
  --org-id NUMBER        Organization for a new project, if you have one (gcloud organizations list)
  --region REGION        Where a new bucket goes. Default: us-east1
  --alert-email EMAIL    Address to email when a daily Google Maps limit is close
  --monthly-budget N     Email the billing admins as spending nears N a month. Default: 1.
                         0 turns it off. Needs --billing-account
  --existing-project     Use a project that already exists and has billing attached
  --existing-bucket      Use a bucket that already exists
  --plan-only            Show the first plan and stop, without changing Google Cloud
USAGE
}

die() { echo "Error: $*" >&2; exit 1; }
step() { printf '\n==> %s\n' "$*"; }

dir="" prefix="" project_id="" bucket="" billing="" org="" region="us-east1" alert_email="" budget=1
create_project=true create_bucket=true plan_only=false

while [ $# -gt 0 ]; do
  case "$1" in
    --dir | --name-prefix | --project-id | --state-bucket | --billing-account | --org-id | --region | --alert-email | --monthly-budget)
      [ $# -ge 2 ] || die "$1 needs a value."
      case "$1" in
        --dir) dir=$2 ;;
        --name-prefix) prefix=$2 ;;
        --project-id) project_id=$2 ;;
        --state-bucket) bucket=$2 ;;
        --billing-account) billing=$2 ;;
        --org-id) org=$2 ;;
        --region) region=$2 ;;
        --alert-email) alert_email=$2 ;;
        --monthly-budget) budget=$2 ;;
      esac
      shift 2
      ;;
    --existing-project) create_project=false; shift ;;
    --existing-bucket) create_bucket=false; shift ;;
    --plan-only) plan_only=true; shift ;;
    -h | --help) usage; exit 0 ;;
    *) usage >&2; die "Unknown option: $1" ;;
  esac
done

if [ -z "$dir" ] || [ -z "$prefix" ]; then
  usage >&2
  die "--dir and --name-prefix are required."
fi
project_id=${project_id:-$prefix}
bucket=${bucket:-$prefix-tofu-state}

# These values are written into configuration files, so only safe characters pass.
[[ $prefix =~ ^[a-z][a-z0-9-]{0,18}[a-z0-9]$ ]] || die "--name-prefix has 2 to 20 lowercase letters, numbers and hyphens, and starts with a letter."
[[ $project_id =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]] || die "A project ID has 6 to 30 lowercase letters, numbers and hyphens, and starts with a letter."
[[ $bucket =~ ^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$ ]] || die "That is not a valid bucket name."
[[ $region =~ ^[A-Za-z0-9-]+$ ]] || die "That is not a valid region."
[[ -z $org || $org =~ ^[0-9]+$ ]] || die "--org-id is a number."
[[ -z $billing || $billing =~ ^[0-9A-F]{6}-[0-9A-F]{6}-[0-9A-F]{6}$ ]] || die "--billing-account looks like 012345-6789AB-CDEF01."
[[ -z $alert_email || $alert_email =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$ ]] || die "--alert-email is not an email address."
[[ $budget =~ ^(0|[1-9][0-9]{0,8})$ ]] || die "--monthly-budget is a whole number."
if $create_project && [ -z "$billing" ]; then die "A new project needs --billing-account."; fi

if command -v tofu >/dev/null; then tf=tofu
elif command -v terraform >/dev/null; then tf=terraform
else die "Install OpenTofu (https://opentofu.org) or Terraform first."; fi
command -v gcloud >/dev/null || die "Install the Google Cloud CLI first: https://cloud.google.com/sdk/docs/install"
command -v git >/dev/null || die "Install git first."

repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
commit=$(git -C "$repo" rev-parse HEAD) || die "Run this from a git clone of two42."
mkdir -p "$dir"
dir=$(cd "$dir" && pwd -P)
case "$dir/" in "$repo"/*) rmdir "$dir" 2>/dev/null || true; die "--dir must be outside this repository, because the state holds your key." ;; esac

# Requests go through the signed-in gcloud account, so no key file is needed.
GOOGLE_OAUTH_ACCESS_TOKEN=$(gcloud auth print-access-token) || die "Sign in first: gcloud auth login"
export GOOGLE_OAUTH_ACCESS_TOKEN

# Keeps a file that is already there, so a run that stopped can start again.
write() {
  if [ -e "$1" ]; then echo "Keeping $1"; cat >/dev/null; else cat >"$1"; echo "Wrote $1"; fi
}

backend() {
  write "$1/backend.tf" <<HCL
terraform {
  backend "gcs" {
    bucket = "$bucket"
    prefix = "$project_id/$1"
  }
}
HCL
}

apply() {
  local plan="setup.tfplan" code=0
  "$tf" -chdir="$1" plan -input=false -detailed-exitcode -out="$plan" || code=$?
  [ "$code" -ne 1 ] || die "The plan failed. Nothing was changed."
  if $plan_only; then rm -f "$1/$plan"; echo "Plan only: nothing was changed."; exit 0; fi
  if [ "$code" -eq 2 ]; then
    local answer=""
    read -r -p "Make these changes in Google Cloud? Type yes to go on: " answer || true
    if [ "$answer" != "yes" ]; then rm -f "$1/$plan"; die "Stopped. Nothing in this plan was changed."; fi
    "$tf" -chdir="$1" apply -input=false "$plan" || { rm -f "$1/$plan"; die "The apply did not finish. Fix the problem above and run the same command again."; }
  fi
  rm -f "$1/$plan"
}

cd "$dir"
mkdir -p bootstrap maps

step "Writing your private configuration in $dir"
write .gitignore <<'TXT'
.terraform/
*.tfstate
*.tfstate.*
*.tfplan
*.tfvars
TXT

write bootstrap/main.tf <<HCL
provider "google" {}

module "bootstrap" {
  source = "git::https://github.com/cwaits6/two42.git//infra/google-bootstrap?ref=$commit"

  project_id      = "$project_id"
  create_project  = $create_project
  org_id          = $([ -n "$org" ] && echo "\"$org\"" || echo null)
  billing_account = $([ -n "$billing" ] && echo "\"$billing\"" || echo null)

  state_bucket        = "$bucket"
  create_state_bucket = $create_bucket
  state_location      = "$region"
}
HCL

if [ -n "$billing" ] && [ "$budget" -ne 0 ]; then
  write bootstrap/budget.tf <<HCL
# Google takes budget requests only through a project with the Budget API on.
provider "google" {
  alias                 = "project"
  billing_project       = "$project_id"
  user_project_override = true
}

module "budget" {
  source    = "git::https://github.com/cwaits6/two42.git//infra/google-budget?ref=$commit"
  providers = { google = google.project }

  name_prefix     = "$prefix"
  billing_account = "$billing"
  project_number  = module.bootstrap.project_number
  monthly_amount  = $budget
}
HCL
fi

write maps/main.tf <<HCL
provider "google" {
  project               = "$project_id"
  billing_project       = "$project_id"
  user_project_override = true
}

module "maps" {
  source     = "git::https://github.com/cwaits6/two42.git//infra/google-maps?ref=$commit"
  project_id = "$project_id"

  name_prefix = "$prefix"
  alert_email = $([ -n "$alert_email" ] && echo "\"$alert_email\"" || echo null)

  # Most requests a day. These stay inside Google's free usage.
  daily_limits = {
    suggestions = 300
    addresses   = 30
    maps        = 300
  }
}

output "maps_server_api_key" {
  value     = module.maps.maps_server_api_key
  sensitive = true
}
HCL

if $create_bucket && [ ! -e bootstrap/backend.tf ]; then
  step "Creating the project and the state bucket, with the state on this computer for now"
  "$tf" -chdir=bootstrap init -input=false
  apply bootstrap
fi

backend bootstrap
# init empties the local state as it copies it, so a second copy stays until
# the one in the bucket is proven.
saved=bootstrap/before-move.tfstate
if $plan_only && { [ -s "$saved" ] || [ -s bootstrap/terraform.tfstate ]; }; then
  die "An earlier run stopped before its state was in the bucket. Run again without --plan-only to finish it."
fi
if [ -s "$saved" ]; then
  # The move may have worked before the run stopped. What is in the bucket is
  # then the newer one, and is never replaced.
  "$tf" -chdir=bootstrap init -input=false -reconfigure || die "The bucket can't be reached. A copy of the state is in $dir/$saved."
  remote=$("$tf" -chdir=bootstrap state pull) || die "The state in the bucket can't be read. A copy is in $dir/$saved."
  if [[ $remote == *'"mode":'* ]]; then
    echo "The state is already in the bucket."
    rm -f "$saved" bootstrap/terraform.tfstate bootstrap/terraform.tfstate.backup
  else
    cp "$saved" bootstrap/terraform.tfstate
    rm -f bootstrap/.terraform/terraform.tfstate
  fi
fi
if [ -s bootstrap/terraform.tfstate ]; then
  step "Moving the state into gs://$bucket"
  cp bootstrap/terraform.tfstate "$saved"
  kept="A copy is in $dir/$saved. Fix the problem and run the same command again."
  "$tf" -chdir=bootstrap init -input=false -migrate-state -force-copy || die "The state did not move. $kept"
  resources=$("$tf" -chdir=bootstrap state list) || die "The state in the bucket can't be read. $kept"
  [ -n "$resources" ] || die "The state in the bucket is empty. $kept"
  "$tf" -chdir=bootstrap plan -input=false -detailed-exitcode ||
    die "The state in the bucket doesn't match Google Cloud. $kept"
  rm -f "$saved" bootstrap/terraform.tfstate bootstrap/terraform.tfstate.backup
else
  step "Checking the project, with the state in gs://$bucket"
  "$tf" -chdir=bootstrap init -input=false
  apply bootstrap
fi

step "Turning on the Google Maps APIs, setting daily limits and making the key"
backend maps
"$tf" -chdir=maps init -input=false
apply maps

cat <<DONE

Done. Read the key with:

  export GOOGLE_OAUTH_ACCESS_TOKEN=\$(gcloud auth print-access-token)
  $tf -chdir="$dir/maps" output -raw maps_server_api_key

Set it as GOOGLE_MAPS_SERVER_API_KEY in your host as a secret, then deploy again.
Commit $dir to a private repository. The state is not in it.
DONE
