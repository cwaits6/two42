locals {
  apis = toset([
    "geocoding-backend.googleapis.com",
    "places.googleapis.com",
    "static-maps-backend.googleapis.com",
  ])
}

resource "google_project_service" "maps" {
  for_each = local.apis

  project = var.project_id
  service = each.value

  # Something else in the project may use the same API.
  disable_on_destroy = false
}

resource "google_apikeys_key" "server" {
  project      = var.project_id
  name         = var.key_name
  display_name = var.key_display_name

  # No application restriction: Vercel has no fixed addresses to limit the key to.
  restrictions {
    dynamic "api_targets" {
      for_each = local.apis
      content {
        service = api_targets.value
      }
    }
  }

  depends_on = [google_project_service.maps]
}
