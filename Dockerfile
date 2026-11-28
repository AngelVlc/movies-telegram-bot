FROM node:24-alpine AS base
ENV APP=/app
WORKDIR $APP
COPY package.json package-lock.json $APP/
RUN npm ci
COPY . $APP

FROM node:24-alpine AS release
ENV NODE_ENV=production
ENV APP=/app
WORKDIR $APP
COPY package.json package-lock.json $APP/
RUN npm ci --omit=dev
COPY . $APP
RUN chmod +x /app/dockerEntryPoint.sh

USER node
ENTRYPOINT [ "/app/dockerEntryPoint.sh" ]
