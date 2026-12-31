output "project_id" {
  description = "ID of the project, once its APIs are on."
  value       = local.project_id
  depends_on  = [google_project_service.needed]
}

output "state_bucket" {
  description = "Name of the bucket that holds the state."
  value       = var.create_state_bucket ? google_storage_bucket.state[0].name : var.state_bucket
}

output "project_number" {
  description = "Number of the project, once its APIs are on."
  value       = var.create_project ? google_project.this[0].number : data.google_project.existing[0].number
  depends_on  = [google_project_service.needed]
}
