# Google Maps key

An OpenTofu and Terraform module that turns on the three Google APIs two42 uses for event locations and makes the key for `GOOGLE_MAPS_SERVER_API_KEY`, limited to those APIs.

[`../setup-google.sh`](../README.md) sets this up for you. To do it yourself, call it from your own private configuration, pinned to a commit you have read:

```hcl
provider "google" {
  project               = "your-project-id"
  billing_project       = "your-project-id"
  user_project_override = true
}

module "two42_maps" {
  source     = "git::https://github.com/cwaits6/two42.git//infra/google-maps?ref=<commit>"
  project_id = "your-project-id"
}

output "maps_server_api_key" {
  value     = module.two42_maps.maps_server_api_key
  sensitive = true
}
```

Before the first run, the project needs a billing account and two APIs turned on:

```bash
gcloud services enable apikeys.googleapis.com cloudresourcemanager.googleapis.com --project=your-project-id
```

After `tofu apply`, read the key with `tofu output -raw maps_server_api_key` and set it in Vercel as a secret.

**The state holds the key in readable form.** Keep the state in a private bucket, never in a repository. This repository has no workflow that applies the module and holds no cloud credentials; keep both in your own private repository.
