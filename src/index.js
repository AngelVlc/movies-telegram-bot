const crypto = require("crypto");
const { Telegraf } = require("telegraf");
const express = require("express");
const bodyParser = require("body-parser");
const Searcher = require("./searcher.js");

const webhookPath = "/webhook-path";
const secretHeader = "x-telegram-bot-api-secret-token";

const matchesSecret = (candidate, secret) => {
  if (!secret || typeof candidate !== "string") {
    return false;
  }

  const received = Buffer.from(candidate);
  const expected = Buffer.from(secret);

  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
};

const decodeServiceUrl = (encodedUrl) => {
  if (typeof encodedUrl !== "string") {
    return null;
  }

  try {
    const url = new URL(Buffer.from(encodedUrl, "base64").toString().trim());

    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      return null;
    }

    return url.toString().replace(/\/$/, "");
  } catch (_) {
    return null;
  }
};

const COMMAND_TTL_MS = 10 * 60 * 1000;

const createHandlers = (bot, searcher, webhookSecret) => {
  const pendingCommands = new Map();

  const getCommand = (chatId) => {
    const pending = pendingCommands.get(chatId);

    if (!pending) {
      return "";
    }

    if (Date.now() - pending.at > COMMAND_TTL_MS) {
      pendingCommands.delete(chatId);
      return "";
    }

    return pending.command;
  };

  const setCommand = (chatId, command) => {
    pendingCommands.set(chatId, { command, at: Date.now() });
  };

  const clearCommand = (chatId) => {
    pendingCommands.delete(chatId);
  };

  const rootHandler = (_req, res) => {
    res.send("OK");
  };

  const setWebhookHandler = (req, res) => {
    if (!matchesSecret(req.query.token, webhookSecret)) {
      return res.status(401).send("Unauthorized");
    }

    const url = decodeServiceUrl(req.query.url);

    if (!url) {
      return res.status(400).send("Invalid URL");
    }

    const webhookUrl = `${url}${webhookPath}`;
    bot.telegram
      .setWebhook(webhookUrl, { secret_token: webhookSecret })
      .then((result) => {
        console.log("Webhook set result: ", result);
        res.send("Webhook set");
      })
      .catch((err) => {
        console.error("Error setting webhook in telegram", err);
        res.status(502).send("Error setting webhook");
      });
  };

  const errorHandler = (err, _req, res, _next) => {
    console.error(err.stack);
    res.status(500).send("Internal error");
  };

  const webhookHandler = async (req, res) => {
    const receivedSecret = req.get
      ? req.get(secretHeader)
      : req.headers && req.headers[secretHeader];

    if (!matchesSecret(receivedSecret, webhookSecret)) {
      return res.status(401).send("Unauthorized");
    }

    const msg = req.body && req.body.message;

    if (!msg || !msg.chat || typeof msg.text !== "string") {
      return res.sendStatus(200);
    }

    const chatId = msg.chat.id;

    if (msg.text.toLowerCase() === "/search") {
      setCommand(chatId, "search");
    }

    const options = {
      parse_mode: "HTML",
    };

    try {
      switch (getCommand(chatId)) {
        case "search":
          await bot.telegram.sendMessage(chatId, "Title to search:", options);
          setCommand(chatId, "title");
          break;

        case "title": {
          const title = msg.text;
          clearCommand(chatId);
          const searchResult = await searcher.searchMovie(title);
          await bot.telegram.sendMessage(chatId, searchResult, options);
          break;
        }

        default: {
          const text = "Valid commands:\n<b>/search</b>";
          await bot.telegram.sendMessage(chatId, text, options);
          break;
        }
      }

      res.sendStatus(200);
    } catch (err) {
      clearCommand(chatId);
      console.error("Error handling Telegram update", err);

      try {
        await bot.telegram.sendMessage(chatId, "Sorry, something went wrong.", options);
      } catch (_) {}

      res.sendStatus(200);
    }
  };

  return {
    rootHandler,
    setWebhookHandler,
    errorHandler,
    webhookHandler,
  };
};

const createApp = ({ bot, searcher, webhookSecret }) => {
  const expressApp = express();
  const handlers = createHandlers(bot, searcher, webhookSecret);

  expressApp.use(bodyParser.json());

  expressApp.get("/", handlers.rootHandler);
  expressApp.get("/setWebhook", handlers.setWebhookHandler);
  expressApp.post(webhookPath, handlers.webhookHandler);
  expressApp.use(handlers.errorHandler);

  return expressApp;
};

const startServer = () => {
  const requiredEnv = ["BOT_TOKEN", "LAMBDA_URL", "WEBHOOK_SECRET"];
  const missingEnv = requiredEnv.filter((name) => !process.env[name]);

  if (missingEnv.length > 0) {
    throw new Error(`Missing required env vars: ${missingEnv.join(", ")}`);
  }

  const searcher = new Searcher(process.env.LAMBDA_URL);
  const bot = new Telegraf(process.env.BOT_TOKEN);
  const expressApp = createApp({
    bot,
    searcher,
    webhookSecret: process.env.WEBHOOK_SECRET,
  });
  const port = process.env.PORT;

  expressApp.listen(port, () => {
    console.log(`App listening on port ${port}!`);
  });
};

if (require.main === module) {
  startServer();
}

module.exports = {
  createHandlers,
  createApp,
  startServer,
  webhookPath,
};
