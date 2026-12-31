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
