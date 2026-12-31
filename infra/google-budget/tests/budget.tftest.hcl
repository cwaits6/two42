mock_provider "google" {}

variables {
  billing_account = "000000-111111-AAAAAA"
  project_number  = "123456789"
}

run "emails_at_three_points_for_one_project" {
  command = plan

  assert {
    condition     = google_billing_budget.monthly.amount[0].specified_amount[0].units == "1" && length(google_billing_budget.monthly.threshold_rules) == 3
    error_message = "The default is 1 a month, with emails at 50%, 90% and 100%."
  }

  assert {
    condition     = tolist(google_billing_budget.monthly.budget_filter[0].projects) == tolist(["projects/123456789"])
    error_message = "The budget should watch only this project."
  }
}

run "refuses_zero" {
  command = plan

  variables {
    monthly_amount = 0
  }

  expect_failures = [var.monthly_amount]
}

run "refuses_part_of_a_unit" {
  command = plan

  variables {
    monthly_amount = 1.5
  }

  expect_failures = [var.monthly_amount]
}
