# Set up Google Cloud

two42 uses Google Cloud for one optional thing: address suggestions and event maps. This folder sets that up with [OpenTofu](https://opentofu.org) or Terraform.

| Path | What it makes |
|---|---|
| [`google-bootstrap`](google-bootstrap) | A project linked to your billing account, the APIs the setup needs, and a private, versioned bucket for the state |
| [`google-maps`](google-maps) | The three Google Maps APIs, one key limited to them, and daily limits that stay inside Google's free usage |
| [`google-budget`](google-budget) | Emails to the billing admins at 50%, 90% and 100% of a monthly amount |
| [`setup-google.sh`](setup-google.sh) | Runs all of these from your computer and moves the state into the bucket |

Vercel, Supabase and Resend are not set up here. See [Deploy](https://docs.two42.io/docs/run/deploy).

## Before you start

1. Make a Google Cloud account and a billing account. This is the one part that has to be done in the [Google Cloud Console](https://console.cloud.google.com/billing).
2. Install [OpenTofu](https://opentofu.org/docs/intro/install/) or Terraform, version 1.9 or newer, and the [Google Cloud CLI](https://cloud.google.com/sdk/docs/install).
3. Sign in and find your billing account ID. The second list is empty if you have no organization, which is fine.

   ```bash
   gcloud auth login
   gcloud billing accounts list
   gcloud organizations list
   ```

## Run the script

```bash
git clone https://github.com/cwaits6/two42.git
cd two42
infra/setup-google.sh \
  --dir ../my-infrastructure \
  --name-prefix prod-mychurch \
  --billing-account 012345-6789AB-CDEF01 \
  --alert-email you@example.com
```

Add `--org-id NUMBER` if you have an organization. Add `--plan-only` to see the first plan without changing anything.

The script:

1. Writes a small configuration in `--dir` that calls these modules, pinned to the commit you cloned.
2. Creates the project and the bucket, with the state on your computer for now.
3. Moves that state into the bucket, checks it, and deletes the copy on your computer.
4. Turns on the Google Maps APIs, sets the daily limits and makes the key, with the state in the bucket from the start.

It shows each plan and waits for you to type `yes`. If it stops partway, run the same command again.

### Names

Everything is named **environment-app-component**, in lowercase with hyphens. `--name-prefix` is the first two parts, and each thing adds its own:

| Thing | Name with `prod-two42` |
|---|---|
| Project | `prod-two42`. It holds every component, so it has none of its own |
| State bucket | `prod-two42-tofu-state` |
| Google Maps key | `prod-two42-maps-server` |
| Daily limits | `prod-two42-places-getplacerequest`, and one like it for each request |
| Daily limit alert | `prod-two42-maps-daily-limits`, sent to `prod-two42-alert-email` |
| Budget | `prod-two42-budget` |

A second environment gets its own prefix, such as `staging-two42`, and its own project.

Project IDs and bucket names are unique across all of Google Cloud, and a project ID can never be changed. If one is taken, choose another prefix, or set just that one with `--project-id` or `--state-bucket`.

### Emails

| Email | When | Option |
|---|---|---|
| A daily limit is close | 80% of a Google Maps limit was used in the last 23 hours | `--alert-email`, off unless you set it |
| You are spending money | Spending in this project reaches 50%, 90% or 100% of the monthly amount | `--monthly-budget`, 1 unless you change it, 0 for none |

The first tells you when to think about raising a limit. The second is a safety net: with the default limits, spending should stay at zero. Neither one stops anything. The daily limits do that.

### If you already have a project or a bucket

| You have | Add | What changes |
|---|---|---|
| A project with billing attached | `--existing-project` | The project is used as it is, and `--billing-account` is needed only for the spending email |
| A bucket for state | `--existing-bucket` | No bucket is made, and the state goes under your project ID in yours from the start |

Keep an existing bucket private and turn on versioning. The script doesn't change its settings.

## After it finishes

1. Read the key with the command the script prints, and set it as `GOOGLE_MAPS_SERVER_API_KEY` in your host as a secret.
2. Commit your folder to a **private** repository.

**The state holds the key in readable form.** Never put state in a repository, and give only people who may see the key access to the bucket.

The daily limits and how to raise them are in [`google-maps`](google-maps/README.md#daily-limits).

To change something later, edit the files in your folder and run:

```bash
export GOOGLE_OAUTH_ACCESS_TOKEN=$(gcloud auth print-access-token)
tofu -chdir=maps plan
tofu -chdir=maps apply
```

To take a newer version of a module, change the commit after `?ref=` and run `init` again.

## Do it by hand

Call the modules from your own configuration instead. For the bootstrap:

```hcl
provider "google" {}

module "bootstrap" {
  source = "git::https://github.com/cwaits6/two42.git//infra/google-bootstrap?ref=<commit>"

  project_id      = "prod-mychurch"
  billing_account = "012345-6789AB-CDEF01"
  state_bucket    = "prod-mychurch-tofu-state"

  # create_project      = false   # use a project you already have
  # create_state_bucket = false   # use a bucket you already have
}
```

1. Run `export GOOGLE_OAUTH_ACCESS_TOKEN=$(gcloud auth print-access-token)`, which lets OpenTofu use your sign-in for an hour. Then run `tofu init` and `tofu apply` with no backend. The state stays on your computer. With a bucket you already have, add the backend in step 2 first and skip step 3.
2. Add the bucket as the backend:

   ```hcl
   terraform {
     backend "gcs" {
       bucket = "prod-mychurch-tofu-state"
       prefix = "prod-mychurch/bootstrap"
     }
   }
   ```

3. Run `tofu init -migrate-state`, then `tofu plan`. When it says there are no changes, delete `terraform.tfstate` and `terraform.tfstate.backup`.
4. In a second folder, call [`google-maps`](google-maps) with the prefix `prod-mychurch/maps`.

This repository has no workflow that applies any of this and holds no cloud credentials. If you want a pipeline, put it in your private repository.

## Test a change

The tests use stand-ins for Google, so they need no account and make nothing:

```bash
infra/setup-google.test.sh
cd infra/google-maps && tofu init -backend=false && tofu test
```

The `Infra` workflow runs them for every module on each pull request that changes this folder.
