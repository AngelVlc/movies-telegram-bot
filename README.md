# Movies Telegram Bot

A Telegram bot that searches for movies and returns results from an external HTTP service. It is built with Node.js and Telegraf, exposes a webhook using Express, and is deployed to Google Cloud Run with Cloud Build and Terraform.

## How it works

1. Telegram sends messages to `POST /webhook-path`.
2. The `/search` command starts a search; the next message from that same chat is used as the title. Pending searches expire after 10 minutes.
3. The bot queries the service configured in `LAMBDA_URL` with `?title=<title>`.
4. Results are sent back to the chat as `N found:` followed by `- Title (Location)`. Internal errors are only logged server-side; users get a generic message.

## Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/` | Health check; responds with `OK`. |
| `POST` | `/webhook-path` | Receives Telegram updates with `X-Telegram-Bot-Api-Secret-Token`. |

## Requirements

- Node.js 24 LTS and npm
- Docker (to run tests and container builds)
- Google Cloud SDK and Terraform 1.5.7 (for deployment; `output -raw` requires 0.14+)

## Local setup

```bash
npm install
cp dev.env.list dev.env
# Fill in BOT_TOKEN, LAMBDA_URL, WEBHOOK_SECRET and PORT in dev.env
export $(grep -v '^#' dev.env | xargs)
npm start
```

Environment variables:

| Variable | Description |
| --- | --- |
| `BOT_TOKEN` | Bot token from BotFather. |
| `LAMBDA_URL` | Base URL of the movie search service. |
| `WEBHOOK_SECRET` | Secret sent to Telegram as `secret_token` and verified in `X-Telegram-Bot-Api-Secret-Token`. |
| `PORT` | Port the server listens on (assigned automatically by Cloud Run). |

To register the webhook for a publicly exposed local instance:

```bash
curl -G \
  --data-urlencode "url=https://<PUBLIC_URL>/webhook-path" \
  --data-urlencode "secret_token=$WEBHOOK_SECRET" \
  "https://api.telegram.org/bot$BOT_TOKEN/setWebhook"
```

### About `WEBHOOK_SECRET`

`WEBHOOK_SECRET` is a new shared secret; it did not exist before. It is not the same as `BOT_TOKEN`: the bot token authenticates the bot against the Telegram API, while this secret authenticates requests coming back to the bot.

Generate it once with `openssl rand -hex 32` and set it in `dev.env` locally and in `terraform/terraform.tfvars` for deployments. Cloud Build passes it to Telegram as `secret_token`, so every update includes `X-Telegram-Bot-Api-Secret-Token`, which `/webhook-path` verifies before processing the message. The app has no public `/setWebhook` endpoint; registration is done directly against the Telegram API.

If it leaks, generate a new value, update it in both places, redeploy and run `setWebhook` again.

## Tests

```bash
npm test
```

They can also be run in the test container:

```bash
make build
make test
make console
```

Jasmine specs live in `src/*.spec.js`.

## Docker

The `Dockerfile` defines two stages:

- `base`: includes production and development dependencies installed with `npm ci`; used for tests.
- `release`: production dependencies only (`npm ci --omit=dev`), runs as the non-root `node` user and starts the app through `dockerEntryPoint.sh`.

```bash
docker build -t movies-telegram-bot --target release .
```

## Deployment

`cloudbuild.yml` automates the pipeline:

1. Copies `terraform/terraform.tfvars` from `gs://terraform-moviestelegrambot/`.
2. Runs the tests using the `base` image.
3. Builds and pushes `gcr.io/$PROJECT_ID/release:$SHORT_SHA` and `:latest`.
4. Runs `terraform init`, `plan` and `apply` with `project_id` and `container_image`.
5. Calls the Telegram API directly to register `<service URL>/webhook-path` with `secret_token`.

Terraform creates the `movies-telegram-bot` service in `us-central1`, injects `BOT_TOKEN`, `LAMBDA_URL` and `WEBHOOK_SECRET` as environment variables, grants public access (`roles/run.invoker` to `allUsers`), and exports the service URL and the sensitive webhook secret. State is stored in the `terraform-moviestelegrambot` bucket with the `state` prefix.

Terraform variables (`terraform/variables.tf`): `project_id`, `container_image`, `bot_token`, `lambda_url` and `webhook_secret`.

### Deployment security notes

- Keep the `terraform-moviestelegrambot` bucket private: public access prevention and uniform bucket-level access enabled, object versioning on, and CMEK if available. Only the Cloud Build service account should read `terraform.tfvars` and write the state.
- `bot_token`, `lambda_url` and `webhook_secret` live in `terraform.tfvars` and in Terraform state. Treat all three as secrets; prefer Secret Manager for production if your setup allows it.
- The Cloud Run service must remain publicly invokable for Telegram, but `/webhook-path` is protected by `WEBHOOK_SECRET`. There is no public `/setWebhook` endpoint. Rotate that secret if it is ever exposed.
- The Terraform step writes `webhook_secret` and `bot_token` to files in `/workspace` with `terraform output -raw`; the final `curl` step only reads those files. Do not echo either value in pipeline logs.
