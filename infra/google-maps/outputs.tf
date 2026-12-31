output "maps_server_api_key" {
  description = "Value for GOOGLE_MAPS_SERVER_API_KEY. It is also stored in the Terraform state."
  value       = google_apikeys_key.server.key_string
  sensitive   = true
}
