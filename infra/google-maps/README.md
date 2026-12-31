# Google Maps key

An OpenTofu and Terraform module that turns on the three Google APIs two42 uses for event locations and makes the key for `GOOGLE_MAPS_SERVER_API_KEY`, limited to those APIs. It also sets daily limits, so a busy day or a leaked key can't run up a bill.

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

## Daily limits

Google gives each kind of request a free amount every month. The defaults stay under it in a 31-day month:

| `daily_limits` | What uses it | Default a day | In 31 days | Free a month |
|---|---|---|---|---|
| `suggestions` | Each pause while typing a location | 300 | 9,300 | 10,000 |
| `addresses` | Picking a suggestion | 30 | 930 | 1,000 |
| `maps` | Opening an event's page that shows a map. One geocoding and one map request each | 300 | 9,300 | 10,000 |

Picking a suggestion ends a typing session. Google bills that as **Place Details Enterprise + Atmosphere**, with 1,000 free, and doesn't charge for the suggestions in that session. [Google's price list](https://developers.google.com/maps/billing-and-pricing/pricing) has the current figures, as of December 2026 the ones above.

When a limit is reached, suggestions or maps stop until Google's next day starts, and people can still type a location. Other projects on the same billing account may share the free amounts.

To raise a limit, and accept that it can cost money:

```hcl
daily_limits = { maps = 1000 }
```

### What going over costs

Google's prices in December 2026, for each 1,000 requests above the free amount, up to 100,000 a month:

| What | Price |
|---|---|
| Suggestions, when the person doesn't pick one | $2.83 |
| Picking a suggestion | $25.00 |
| Showing a map | $7.00 ($5.00 geocoding and $2.00 map) |

### Get an email before a limit is reached

Set `alert_email`, and Google Cloud sends an email when 80% of a limit was used in the last 24 hours. `alert_at_percent` changes the 80. The alert is free today. Google's [price list](https://cloud.google.com/products/observability/pricing) has a charge from September 2027, about $0.70 a month with the default limits. Leave `alert_email` unset to go without.

Requests two42 never makes, such as photos and nearby search, are set to 0.

## Set it up

Before the first run, the project needs a billing account and two APIs turned on:

```bash
gcloud services enable apikeys.googleapis.com cloudresourcemanager.googleapis.com --project=your-project-id
```

After `tofu apply`, read the key with `tofu output -raw maps_server_api_key` and set it in Vercel as a secret.

**The state holds the key in readable form.** Keep the state in a private bucket, never in a repository. This repository has no workflow that applies the module and holds no cloud credentials; keep both in your own private repository.
