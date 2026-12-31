locals {
  alert_metrics = {
    "places.googleapis.com/AutocompletePlacesRequest"     = var.daily_limits.suggestions
    "places.googleapis.com/GetPlaceRequest"               = var.daily_limits.addresses
    "geocoding-backend.googleapis.com/billable_default"   = var.daily_limits.maps
    "static-maps-backend.googleapis.com/billable_default" = var.daily_limits.maps
  }

  # 23h because Google refuses to save an alert that looks back a whole day.
  # One clause for each different limit, because Google may charge for each
  # metric an alert names.
  alert_clauses = [
    for limit in distinct([for limit in values(local.alert_metrics) : limit if limit > 0]) : format(
      "sum by (quota_metric) (increase(serviceruntime_googleapis_com:quota_rate_net_usage{monitored_resource=\"consumer_quota\",quota_metric=~\"%s\"}[23h])) >= %g",
      join("|", [for metric, value in local.alert_metrics : metric if value == limit]),
      limit * var.alert_at_percent / 100
    )
  ]

  alerts = var.alert_email != null && length(local.alert_clauses) > 0
}

resource "google_monitoring_notification_channel" "email" {
  count = local.alerts ? 1 : 0

  project      = var.project_id
  display_name = "${var.name_prefix}-alert-email"
  type         = "email"
  labels       = { email_address = var.alert_email }

  depends_on = [google_project_service.maps]
}

resource "google_monitoring_alert_policy" "daily_limits" {
  count = local.alerts ? 1 : 0

  project               = var.project_id
  display_name          = "${var.name_prefix}-maps-daily-limits"
  combiner              = "OR"
  notification_channels = [google_monitoring_notification_channel.email[0].name]

  conditions {
    display_name = "${var.alert_at_percent}% of a daily limit used in the last 23 hours"

    condition_prometheus_query_language {
      query               = join("\nor\n", local.alert_clauses)
      duration            = "0s"
      evaluation_interval = "300s"

      # A new project has no usage yet, so Google doesn't know the metric.
      disable_metric_validation = true
    }
  }

  documentation {
    mime_type = "text/markdown"
    content   = "two42 is close to a daily Google Maps limit. At the limit, address suggestions or event maps stop until Google's next day starts, and people can still type a location. If this keeps happening, raise `daily_limits` in your configuration. Requests above Google's free usage cost money."
  }
}
