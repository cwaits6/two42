locals {
  project_id = var.create_project ? google_project.this[0].project_id : var.project_id
}

resource "google_project" "this" {
  count = var.create_project ? 1 : 0

  name            = coalesce(var.project_name, var.project_id)
  project_id      = var.project_id
  org_id          = var.org_id
  billing_account = var.billing_account
  deletion_policy = "PREVENT"
}

data "google_project" "existing" {
  count = var.create_project ? 0 : 1

  project_id = var.project_id
}

resource "google_project_service" "needed" {
  for_each = toset([
    "apikeys.googleapis.com",
    "billingbudgets.googleapis.com",
    "cloudbilling.googleapis.com",
    "cloudresourcemanager.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "serviceusage.googleapis.com",
    "storage.googleapis.com",
    "sts.googleapis.com",
  ])

  project = local.project_id
  service = each.value

  # Something else in the project may use the same API.
  disable_on_destroy = false
}

resource "google_storage_bucket" "state" {
  count = var.create_state_bucket ? 1 : 0

  project                     = local.project_id
  name                        = var.state_bucket
  location                    = var.state_location
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  versioning {
    enabled = true
  }

  lifecycle_rule {
    condition {
      num_newer_versions = 20
      with_state         = "ARCHIVED"
    }
    action {
      type = "Delete"
    }
  }

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_project_service.needed]
}
