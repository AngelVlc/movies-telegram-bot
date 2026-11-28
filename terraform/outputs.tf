output "url" {
  value = google_cloud_run_service.movies-telegram-bot.status[0].url
}

output "webhook_secret" {
  value     = var.webhook_secret
  sensitive = true
}
