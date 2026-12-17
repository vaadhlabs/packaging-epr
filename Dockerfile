# One image for the web app and the worker. Node 24 runs the TypeScript
# sources directly, so only the browser pages need a build step.
FROM node:24-alpine AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY checker/package.json checker/
COPY app/package.json app/
RUN npm ci

FROM deps AS build
COPY checker checker
COPY app app
RUN npm run build -w app

FROM node:24-alpine
ENV NODE_ENV=production NODE_NO_WARNINGS=1
WORKDIR /repo
COPY package.json package-lock.json ./
COPY checker/package.json checker/
COPY app/package.json app/
RUN npm ci --omit=dev && npm cache clean --force
COPY app/src app/src
COPY app/migrations app/migrations
COPY app/sample app/sample
COPY --from=build /repo/app/dist app/dist
WORKDIR /repo/app
USER node
EXPOSE 3000
CMD ["node", "src/server.ts"]
