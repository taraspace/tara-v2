# The website (APP=web) or HQ (APP=hq): Next.js standalone. The addresses of the core and the API are read when
# the app is built (its rewrites), so they are build arguments: the names of the other containers.
FROM node:22-bookworm-slim AS build
ARG APP=web
ARG CORE_URL=http://core:4870
ARG API_URL=http://api:4871
ARG CORE_HQ_URL=http://core:4872
ARG NEXT_PUBLIC_SITE_URL
RUN npm install -g bun@1.5.0
WORKDIR /src
COPY . .
RUN bun install --frozen-lockfile
ENV NEXT_STANDALONE=1 NEXT_TELEMETRY_DISABLED=1 CORE_URL=$CORE_URL API_URL=$API_URL CORE_HQ_URL=$CORE_HQ_URL NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL
RUN cd apps/$APP && bunx next build
# Standalone output keeps the monorepo's layout; static files and public/ are copied in beside the server.
# The build may already make public/ (files it traced), so copy its contents, never the folder into itself.
RUN mkdir /out && cp -r apps/$APP/.next/standalone/. /out/ \
    && mkdir -p /out/apps/$APP/.next && cp -r apps/$APP/.next/static /out/apps/$APP/.next/static \
    && if [ -d apps/$APP/public ]; then mkdir -p /out/apps/$APP/public && cp -r apps/$APP/public/. /out/apps/$APP/public/; fi

FROM node:22-bookworm-slim
ARG APP=web
# Server-side fetches (the public review pages) read this at run time, not only the build's rewrites.
ARG CORE_URL=http://core:4870
WORKDIR /app
COPY --from=build --chown=node /out ./
USER node
ENV CORE_URL=$CORE_URL NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1 APP=$APP
EXPOSE 3000
# Asked every second while it starts, so a deploy does not wait 10 seconds for each container's first answer.
HEALTHCHECK --start-period=30s --start-interval=1s --interval=10s --timeout=3s --retries=5 CMD node -e "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.status<500?0:1),()=>process.exit(1))"
CMD ["sh", "-c", "node apps/$APP/server.js"]
