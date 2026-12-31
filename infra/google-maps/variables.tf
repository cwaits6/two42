variable "project_id" {
  description = "ID of a Google Cloud project with a billing account attached."
  type        = string
}

variable "key_name" {
  description = "Name of the key inside the project. Changing it makes a new key and deletes the old one."
  type        = string
  default     = "two42-maps-server"

  validation {
    condition     = can(regex("^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$", var.key_name))
    error_message = "Use up to 63 lowercase letters, numbers and hyphens, starting with a letter."
  }
}

variable "key_display_name" {
  description = "Name shown for the key in the Google Cloud Console."
  type        = string
  default     = "two42 maps (server)"
}

variable "daily_limits" {
  description = "Most requests to Google in a day. The defaults keep a month inside Google's free usage. -1 means no limit."
  type = object({
    suggestions = optional(number, 300)
    addresses   = optional(number, 30)
    maps        = optional(number, 300)
  })
  default  = {}
  nullable = false
}

variable "alert_email" {
  description = "Address that gets an email when a daily limit is close. Leave null for no alert."
  type        = string
  default     = null
}

variable "alert_at_percent" {
  description = "How much of a daily limit is used when the email goes out."
  type        = number
  default     = 80

  validation {
    condition     = var.alert_at_percent > 0 && var.alert_at_percent <= 100
    error_message = "Use a percentage from 1 to 100."
  }
}
