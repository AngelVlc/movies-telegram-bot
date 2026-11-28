# Movies Telegram Bot

A Telegram bot that searches for movies and returns results from an external HTTP service. It is built with Node.js and Telegraf, exposes a webhook using Express, and is deployed to Google Cloud Run with Cloud Build and Terraform.

## How it works

1. Telegram sends messages to `POST /webhook-path`.
2. The `/search` command starts a search; the next message is used as the title.
3. The bot queries the service configured in `LAMBDA_URL` with `?title=<title>`.
4. Results are sent back to the chat as `N found:` followed by `- Title (Location)`.

## Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/` | Health check; responds with `OK`. |
| `GET` | `/setWebhook?url=<base64 URL>` | Sets the Telegram webhook to `<URL>/webhook-path`. |
| `POST` | `/webhook-path` | Receives Telegram updates. |

## Requirements

- Node.js 14 and npm
- Docker (to run tests and container builds)
- Google Cloud SDK and Terraform 0.13.5 (for deployment)

## Local setup

```bash
npm install
cp dev.env.list dev.env
# Fill in BOT_TOKEN, LAMBDA_URL and PORT in dev.env
export $(grep -v '^#' dev.env | xargs)
npm start
```

Environment variables:

| Variable | Description |
| --- | --- |
| `BOT_TOKEN` | Bot token from BotFather. |
| `LAMBDA_URL` | Base URL of the movie search service. |
| `PORT` | Port the server listens on (assigned automatically by Cloud Run). |

To register the webhook for a publicly exposed local instance:

```bash
curl "http://localhost:<PORT>/setWebhook?url=$(printf 'https://<PUBLIC_URL>' | base64)"
```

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

- `base`: includes production and development dependencies; used for tests.
- `release`: production dependencies only; this is the deployed image and runs `npm start` through `dockerEntryPoint.sh`.

```bash
docker build -t movies-telegram-bot --target release .
```

## Deployment

`cloudbuild.yml` automates the pipeline:

1. Copies `terraform/terraform.tfvars` from `gs://terraform-moviestelegrambot/`.
2. Runs the tests using the `base` image.
3. Builds and pushes `gcr.io/$PROJECT_ID/release:$SHORT_SHA` and `:latest`.
4. Runs `terraform init`, `plan` and `apply` with `project_id` and `container_image`.
5. Registers the Telegram webhook with the URL output by Terraform.

Terraform creates the `movies-telegram-bot` service in `us-central1`, injects `BOT_TOKEN` and `LAMBDA_URL` as environment variables, grants public access (`roles/run.invoker` to `allUsers`), and exports the service URL. State is stored in the `terraform-moviestelegrambot` bucket with the `state` prefix.

Terraform variables (`terraform/variables.tf`): `project_id`, `container_image`, `bot_token` and `lambda_url`.
