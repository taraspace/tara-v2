# The Rust core. Built on the machine it runs on (or in the deploy workflow), never in CI.
FROM rust:1-slim-bookworm AS build
# aws-lc-sys (TLS) needs a C toolchain and cmake.
RUN apt-get update && apt-get install -y --no-install-recommends build-essential cmake clang pkg-config perl && rm -rf /var/lib/apt/lists/*
WORKDIR /src

# Pentool is built from the copy in this repo with the same Debian bookworm glibc as the runtime image. The published
# Linux release needs GLIBC_2.43, which bookworm does not have, so it cannot simply be downloaded here.
FROM build AS pentool-build
WORKDIR /src
COPY pentool pentool
RUN cd pentool && cargo build --release --locked --bin pentool && cp target/release/pentool /pentool

# Step 1: the same workspace with every source file emptied, so the dependencies (most of the build time) are
# compiled once and kept as their own layer. It changes only when a Cargo.toml or Cargo.lock does.
FROM build AS stubs
COPY Cargo.toml Cargo.lock rustfmt.toml ./
COPY crates crates
COPY services/core services/core
RUN find crates services/core -name '*.rs' | while read -r f; do \
      case "$f" in \
        */src/main.rs|*/src/bin/*.rs) echo 'fn main() {}' > "$f" ;; \
        */src/lib.rs) : > "$f" ;; \
        *) rm "$f" ;; \
      esac; \
    done \
 && find crates services/core -type f ! -name '*.rs' ! -name Cargo.toml -delete

FROM build AS compile
COPY --from=stubs /src /src
RUN cargo build --release --locked -p tara-core

# Step 2: the real sources. Touched so cargo sees them as newer than the empty ones it just built.
COPY crates crates
COPY services/core services/core
# Files the crates read at build: the sign-in tables (for tests) and the chat style settings.
COPY services/api/drizzle services/api/drizzle
COPY packages/sdk/src/thread-style.json packages/sdk/src/thread-style.json
RUN find crates services/core -type f \( -name '*.rs' -o -name Cargo.toml \) -exec touch {} + \
 && cargo build --release --locked -p tara-core && cp target/release/tara-core /tara-core

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl ffmpeg fonts-dejavu-core && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --home /app tara
WORKDIR /app
COPY --from=compile /tara-core /usr/local/bin/tara-core
COPY --from=pentool-build /pentool /usr/local/bin/pentool
COPY config config
RUN mkdir -p /app/.data/spaces && chown -R tara /app/.data
USER tara
ENV CORE_BIND=0.0.0.0:4870 CORE_HQ_BIND=0.0.0.0:4872 ROUTING_CONFIG=config/routes.json SPACES_DIR=/app/.data/spaces FFMPEG_BIN=/usr/bin/ffmpeg FFMPEG_FONT=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf PENTOOL_BIN=/usr/local/bin/pentool
EXPOSE 4870 4872
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD curl -fsS http://127.0.0.1:4870/health || exit 1
ENTRYPOINT ["tara-core"]
