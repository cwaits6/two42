variable "billing_account" {
  description = "ID of the billing account the project uses."
  type        = string
}

variable "project_number" {
  description = "Number of the project to watch, from the bootstrap module's project_number output."
  type        = string
}

variable "monthly_amount" {
  description = "Whole amount in the billing account's currency. Emails go out at 50%, 90% and 100% of it. Spending is not stopped."
  type        = number
  default     = 1

  validation {
    condition     = var.monthly_amount >= 1 && floor(var.monthly_amount) == var.monthly_amount
    error_message = "Use a whole number, 1 or more."
  }
}

variable "name_prefix" {
  description = "Starts the budget's name, as environment-app."
  type        = string
  default     = "prod-two42"
}
