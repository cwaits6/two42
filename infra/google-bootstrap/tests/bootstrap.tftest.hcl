mock_provider "google" {}

variables {
  project_id      = "prod-example"
  billing_account = "000000-111111-AAAAAA"
  state_bucket    = "prod-example-tofu-state"
}

run "makes_a_project_and_a_private_bucket" {
  command = plan

  assert {
    condition     = google_project.this[0].project_id == "prod-example" && google_project.this[0].name == "prod-example"
    error_message = "The project's name should default to its ID."
  }

  assert {
    condition     = google_storage_bucket.state[0].public_access_prevention == "enforced" && google_storage_bucket.state[0].uniform_bucket_level_access && google_storage_bucket.state[0].versioning[0].enabled
    error_message = "The state bucket must be private and versioned."
  }

  assert {
    condition     = contains(["us-east1", "us-central1", "us-west1"], lower(google_storage_bucket.state[0].location))
    error_message = "The default region must be in the free tier."
  }
}

run "uses_an_existing_project_and_bucket" {
  command = plan

  variables {
    create_project      = false
    create_state_bucket = false
    billing_account     = null
  }

  assert {
    condition     = length(google_project.this) == 0 && length(google_storage_bucket.state) == 0
    error_message = "Nothing that already exists should be made."
  }

  assert {
    condition     = output.state_bucket == "prod-example-tofu-state"
    error_message = "The existing bucket's name should be passed on."
  }
}

run "refuses_a_new_project_without_billing" {
  command = plan

  variables {
    billing_account = null
  }

  expect_failures = [var.billing_account]
}
