const { createHandlers } = require("./index.js");

describe("index handlers", () => {
  const webhookSecret = "test-webhook-secret";
  let bot;
  let searcher;
  let handlers;

  const createResponse = () => {
    const statusSend = jasmine.createSpy("statusSend");

    return {
      send: jasmine.createSpy("send"),
      sendStatus: jasmine.createSpy("sendStatus"),
      statusSend,
      status: jasmine.createSpy("status").and.callFake(() => {
        return { send: statusSend };
      }),
    };
  };

  const messageRequest = (text, chatId = 1) => {
    return {
      headers: { "x-telegram-bot-api-secret-token": webhookSecret },
      body: {
        message: {
          text,
          chat: { id: chatId },
        },
      },
    };
  };

  beforeEach(() => {
    bot = {
      telegram: {
        setWebhook: jasmine.createSpy("setWebhook").and.returnValue(Promise.resolve(true)),
        sendMessage: jasmine.createSpy("sendMessage"),
      },
    };

    searcher = {
      searchMovie: jasmine.createSpy("searchMovie").and.returnValue(Promise.resolve("movie result")),
    };

    handlers = createHandlers(bot, searcher, webhookSecret);
  });

  it("should return OK in root handler", () => {
    const res = createResponse();

    handlers.rootHandler({}, res);

    expect(res.send).toHaveBeenCalledWith("OK");
  });

  it("should set telegram webhook with the secret from base64 query", async () => {
    const req = {
      query: {
        url: Buffer.from("https://movies.example.com").toString("base64"),
        token: webhookSecret,
      },
    };
    const res = createResponse();

    handlers.setWebhookHandler(req, res);
    await Promise.resolve();

    expect(bot.telegram.setWebhook).toHaveBeenCalledWith(
      "https://movies.example.com/webhook-path",
      { secret_token: webhookSecret }
    );
    expect(res.send).toHaveBeenCalledWith("Webhook set");
  });

  it("should reject setWebhook without a valid token", () => {
    const req = {
      query: {
        url: Buffer.from("https://movies.example.com").toString("base64"),
        token: "wrong",
      },
    };
    const res = createResponse();

    handlers.setWebhookHandler(req, res);

    expect(bot.telegram.setWebhook).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.statusSend).toHaveBeenCalledWith("Unauthorized");
  });

  it("should reject a non-https service url", () => {
    const req = {
      query: {
        url: Buffer.from("http://movies.example.com").toString("base64"),
        token: webhookSecret,
      },
    };
    const res = createResponse();

    handlers.setWebhookHandler(req, res);

    expect(bot.telegram.setWebhook).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("should reject a service url with credentials or query params", () => {
    const req = {
      query: {
        url: Buffer.from("https://user:pass@movies.example.com?a=b").toString("base64"),
        token: webhookSecret,
      },
    };
    const res = createResponse();

    handlers.setWebhookHandler(req, res);

    expect(bot.telegram.setWebhook).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("should ask for title when command is /search", async () => {
    const res = createResponse();

    await handlers.webhookHandler(messageRequest("/search"), res);

    expect(bot.telegram.sendMessage).toHaveBeenCalledWith(
      1,
      "Title to search:",
      { parse_mode: "HTML" }
    );
    expect(res.sendStatus).toHaveBeenCalledWith(200);
  });

  it("should search and return results on title step", async () => {
    const res1 = createResponse();
    const res2 = createResponse();

    await handlers.webhookHandler(messageRequest("/search"), res1);
    await handlers.webhookHandler(messageRequest("Matrix"), res2);

    expect(searcher.searchMovie).toHaveBeenCalledWith("Matrix");
    expect(bot.telegram.sendMessage).toHaveBeenCalledWith(
      1,
      "movie result",
      { parse_mode: "HTML" }
    );
    expect(res2.sendStatus).toHaveBeenCalledWith(200);
  });

  it("should send an error message when search fails", async () => {
    searcher.searchMovie.and.returnValue(Promise.reject("boom"));

    const res1 = createResponse();
    const res2 = createResponse();

    await handlers.webhookHandler(messageRequest("/search"), res1);
    await handlers.webhookHandler(messageRequest("Matrix"), res2);

    expect(bot.telegram.sendMessage).toHaveBeenCalledWith(
      1,
      "Sorry, something went wrong.",
      { parse_mode: "HTML" }
    );
    expect(res2.sendStatus).toHaveBeenCalledWith(200);
  });

  it("should keep search state isolated per chat", async () => {
    searcher.searchMovie.and.returnValues(
      Promise.resolve("matrix results"),
      Promise.resolve("alien results")
    );

    await handlers.webhookHandler(messageRequest("/search", 1), createResponse());
    await handlers.webhookHandler(messageRequest("/search", 2), createResponse());
    await handlers.webhookHandler(messageRequest("Matrix", 1), createResponse());
    await handlers.webhookHandler(messageRequest("Alien", 2), createResponse());

    expect(searcher.searchMovie).toHaveBeenCalledWith("Matrix");
    expect(searcher.searchMovie).toHaveBeenCalledWith("Alien");
    expect(bot.telegram.sendMessage).toHaveBeenCalledWith(
      1,
      "matrix results",
      { parse_mode: "HTML" }
    );
    expect(bot.telegram.sendMessage).toHaveBeenCalledWith(
      2,
      "alien results",
      { parse_mode: "HTML" }
    );
  });

  it("should send help text for unknown commands", async () => {
    const res = createResponse();

    await handlers.webhookHandler(messageRequest("hello"), res);

    expect(bot.telegram.sendMessage).toHaveBeenCalledWith(
      1,
      "Valid commands:\n<b>/search</b>",
      { parse_mode: "HTML" }
    );
    expect(res.sendStatus).toHaveBeenCalledWith(200);
  });

  it("should reject webhook updates without the secret header", async () => {
    const req = messageRequest("hello");
    delete req.headers;
    const res = createResponse();

    await handlers.webhookHandler(req, res);

    expect(bot.telegram.sendMessage).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it("should ignore updates that do not contain a text message", async () => {
    const req = {
      headers: { "x-telegram-bot-api-secret-token": webhookSecret },
      body: { edited_message: { text: "hello", chat: { id: 1 } } },
    };
    const res = createResponse();

    await handlers.webhookHandler(req, res);

    expect(bot.telegram.sendMessage).not.toHaveBeenCalled();
    expect(res.sendStatus).toHaveBeenCalledWith(200);
  });
});
