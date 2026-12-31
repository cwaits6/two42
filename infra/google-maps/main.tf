locals {
  apis = toset([
    "geocoding-backend.googleapis.com",
    "places.googleapis.com",
    "static-maps-backend.googleapis.com",
  ])

  # The key reaches everything in these APIs, so what two42 never calls gets 0.
  daily_limits = {
    "places.googleapis.com" = {
      AutocompletePlacesRequestPerDayPerProject       = var.daily_limits.suggestions
      GetPlaceRequestPerDayPerProject                 = var.daily_limits.addresses
      GetPhotoMediaRequestPerDayPerProject            = 0
      LookupMediaRequestPerDayPerProject              = 0
      LookupReviewPostsRequestPerDayPerProject        = 0
      LookupUserContentSummaryRequestPerDayPerProject = 0
      SearchMediaRequestPerDayPerProject              = 0
      SearchNearbyRequestPerDayPerProject             = 0
      SearchReviewPostsRequestPerDayPerProject        = 0
      SearchTextRequestPerDayPerProject               = 0
    }
    "geocoding-backend.googleapis.com" = {
      BillableDefaultPerDayPerProject      = var.daily_limits.maps
      V4GeocodeAddressPerDayPerProject     = 0
      V4GeocodeLocationPerDayPerProject    = 0
      V4GeocodePlacePerDayPerProject       = 0
      V4SearchDestinationsPerDayPerProject = 0
    }
    "static-maps-backend.googleapis.com" = {
      BillableDefaultPerDayPerProject = var.daily_limits.maps
      # Counts only in a project that has a URL signing secret.
      BillableUnsignedbucketPerDayPerProject = var.daily_limits.maps
    }
  }

  quotas = merge([
    for service, limits in local.daily_limits : {
      for id, value in limits : "${service}/${id}" => { service = service, id = id, value = value }
    }
  ]...)
}

resource "google_project_service" "maps" {
  for_each = setunion(local.apis, ["cloudquotas.googleapis.com", "monitoring.googleapis.com"])

  project = var.project_id
  service = each.value

  # Something else in the project may use the same API.
  disable_on_destroy = false
}

resource "google_cloud_quotas_quota_preference" "daily" {
  for_each = local.quotas

  parent   = "projects/${var.project_id}"
  name     = "${var.name_prefix}-${replace(split(".", each.value.service)[0], "-backend", "")}-${lower(trimsuffix(each.value.id, "PerDayPerProject"))}"
  service  = each.value.service
  quota_id = each.value.id

  quota_config {
    preferred_value = each.value.value
  }

  # Google otherwise refuses a cut this large.
  ignore_safety_checks = "QUOTA_DECREASE_BELOW_USAGE,QUOTA_DECREASE_PERCENTAGE_TOO_HIGH"

  # Google can't rename one, so a new prefix leaves these names as they are.
  lifecycle {
    ignore_changes = [name]
  }

  depends_on = [google_project_service.maps]
}

resource "google_apikeys_key" "server" {
  project      = var.project_id
  name         = "${var.name_prefix}-maps-server"
  display_name = "${var.name_prefix}-maps-server"

  # No application restriction: Vercel has no fixed addresses to limit the key to.
  restrictions {
    dynamic "api_targets" {
      for_each = local.apis
      content {
        service = api_targets.value
      }
    }
  }

  # The limits come first, so the key never works without them.
  depends_on = [google_cloud_quotas_quota_preference.daily]
}
