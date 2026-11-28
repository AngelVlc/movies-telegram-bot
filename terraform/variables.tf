variable "project_id" {
  description = "Google Cloud project ID"
}

variable "container_image" {
  description = "Container imaged used in the service"
}

variable "bot_token" {
  description = "Telegram bot token"
}

variable "lambda_url" {
  description = "Lambda url"
}

variable "webhook_secret" {
  description = "Shared secret used to protect the webhook endpoints"
}
