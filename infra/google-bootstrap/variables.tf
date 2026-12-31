variable "project_id" {
  description = "ID of the Google Cloud project, unique across all of Google Cloud. It can never be changed."
  type        = string
}

variable "create_project" {
  description = "Set to false to use a project that already exists. Attach a billing account to it yourself."
  type        = bool
  default     = true
}

variable "project_name" {
  description = "Name shown for the new project. Defaults to its ID."
  type        = string
  default     = null
}

variable "org_id" {
  description = "Number of the Google Cloud organization the new project goes in. Leave null for an account without one."
  type        = string
  default     = null
}

variable "billing_account" {
  description = "ID of the billing account for the new project."
  type        = string
  default     = null

  validation {
    condition     = !var.create_project || var.billing_account != null
    error_message = "A new project needs billing_account."
  }
}

variable "state_bucket" {
  description = "Name of the bucket that holds the state, unique across all of Google Cloud."
  type        = string
}

variable "create_state_bucket" {
  description = "Set to false to use a bucket that already exists."
  type        = bool
  default     = true
}

variable "state_location" {
  description = "Where the new bucket is. Cloud Storage's free tier covers only us-east1, us-central1 and us-west1."
  type        = string
  default     = "us-east1"
}
