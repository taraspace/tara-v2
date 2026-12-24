# Better Auth and booking (services/api), on Bun. Also runs the sign-in tables' migrations.
FROM oven/bun:1.5.0-slim
WORKDIR /app
COPY package.json bun.lock ./
COPY packages packages
COPY services/api services/api
# Only the workspaces the API needs; the rest of the lockfile is left alone.
COPY apps/web/package.json apps/web/package.json
COPY apps/hq/package.json apps/hq/package.json
COPY apps/cli/package.json apps/cli/package.json
COPY apps/desktop/package.json apps/desktop/package.json
RUN bun install --frozen-lockfile --production --filter @tara/api
USER bun
ENV HOST=0.0.0.0 PORT=4871 NODE_ENV=production
EXPOSE 4871
# Asked every second while it starts, so a deploy does not wait 10 seconds for each container's first answer.
HEALTHCHECK --start-period=30s --start-interval=1s --interval=10s --timeout=3s --retries=5 CMD bun -e "fetch('http://127.0.0.1:4871/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
WORKDIR /app/services/api
CMD ["bun", "src/main.ts"]
