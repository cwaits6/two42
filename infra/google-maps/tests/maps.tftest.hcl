mock_provider "google" {}

variables {
  project_id = "prod-example"
}

run "limits_the_key_to_three_apis" {
  command = plan

  assert {
    condition = toset(google_apikeys_key.server.restrictions[0].api_targets[*].service) == toset([
      "geocoding-backend.googleapis.com",
      "places.googleapis.com",
      "static-maps-backend.googleapis.com",
    ])
    error_message = "The key must reach only the APIs two42 calls."
  }
}

run "stays_inside_the_free_usage" {
  command = plan

  assert {
    condition     = 31 * var.daily_limits.suggestions <= 10000 && 31 * var.daily_limits.addresses <= 1000 && 31 * var.daily_limits.maps <= 10000
    error_message = "A 31-day month at the default limits must stay inside Google's free usage."
  }

  assert {
    condition     = length([for q in google_cloud_quotas_quota_preference.daily : q if q.quota_config[0].preferred_value == "0"]) == 12 && length(google_cloud_quotas_quota_preference.daily) == 17
    error_message = "Requests two42 never makes must be 0."
  }

  assert {
    condition     = length(google_monitoring_alert_policy.daily_limits) == 0
    error_message = "There is no alert without an address."
  }
}

run "raises_one_limit_and_keeps_the_rest" {
  command = plan

  variables {
    daily_limits = { maps = 1000 }
  }

  assert {
    condition     = google_cloud_quotas_quota_preference.daily["geocoding-backend.googleapis.com/BillableDefaultPerDayPerProject"].quota_config[0].preferred_value == "1000" && google_cloud_quotas_quota_preference.daily["places.googleapis.com/GetPlaceRequestPerDayPerProject"].quota_config[0].preferred_value == "30"
    error_message = "Only the maps limit should change."
  }
}

run "emails_at_80_percent" {
  command = plan

  variables {
    alert_email = "someone@example.com"
  }

  assert {
    condition     = length(local.alert_clauses) == 2 && strcontains(join(" ", local.alert_clauses), ">= 240") && strcontains(join(" ", local.alert_clauses), ">= 24")
    error_message = "The alert should fire at 240 and 24, with one clause for each different limit."
  }
}

run "has_no_alert_without_limits" {
  command = plan

  variables {
    alert_email  = "someone@example.com"
    daily_limits = { suggestions = -1, addresses = -1, maps = -1 }
  }

  assert {
    condition     = length(google_monitoring_alert_policy.daily_limits) == 0
    error_message = "With no limits there is nothing to warn about."
  }
}

run "names_fit_the_longest_prefix" {
  command = plan

  variables {
    name_prefix = "prod-twentycharacter"
  }

  assert {
    condition     = google_apikeys_key.server.name == "prod-twentycharacter-maps-server" && alltrue([for q in google_cloud_quotas_quota_preference.daily : length(q.name) <= 63])
    error_message = "Every name starts with the prefix and has 63 characters or fewer."
  }
}

run "refuses_a_bad_prefix" {
  command = plan

  variables {
    name_prefix = "Prod_two42"
  }

  expect_failures = [var.name_prefix]
}

run "refuses_a_bad_limit" {
  command = plan

  variables {
    daily_limits = { maps = -5 }
  }

  expect_failures = [var.daily_limits]
}

run "refuses_a_bad_percentage" {
  command = plan

  variables {
    alert_at_percent = 120
  }

  expect_failures = [var.alert_at_percent]
}
