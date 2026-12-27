# The Rust core. Built in GitHub Actions (images.yml), or on the machine it runs on.
# The same Rust as rust-toolchain.toml: move both together.
#
# COMPILED is where compiling starts: `build` (nothing compiled yet), or an image of the `compile` stage below, kept
# by core-build.yml, so only the crates that changed since then are compiled again.
ARG COMPILED=build

FROM rust:1.100.1-slim-bookworm AS build
# ring (TLS and SSH) needs a C toolchain.
RUN apt-get update && apt-get install -y --no-install-recommends build-essential cmake clang pkg-config perl rsync && rm -rf /var/lib/apt/lists/*
WORKDIR /src

FROM scratch AS sources
COPY Cargo.toml Cargo.lock rustfmt.toml /
COPY crates /crates
COPY services/core /services/core
# Files the crates read at build: the sign-in tables (for tests) and the chat style settings.
COPY services/api/drizzle /services/api/drizzle
COPY packages/sdk/src/thread-style.json /packages/sdk/src/thread-style.json

FROM ${COMPILED} AS compile
# Cargo rebuilds what has a newer date. rsync compares contents (-c) and writes only the files that differ, dated now,
# so an unchanged crate keeps its date and is not compiled again. A folder a macro reads (migrations) needs a build.rs
# that watches it, or a new file in it goes unnoticed.
RUN --mount=type=bind,from=sources,target=/new \
    rsync -rc --delete --exclude=/target /new/ /src/ \
 && cargo build --release --locked -p tara-core && cp target/release/tara-core /tara-core

FROM debian:bookworm-slim AS pdfium
# PDFium, for reading PDFs (crates/pdf). The version matches the `pdfium_8179` feature of pdfium-render.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/* \
    && curl -fsSL -o /pdfium.tgz https://github.com/bblanchon/pdfium-binaries/releases/download/chromium%2F8179/pdfium-linux-x64.tgz \
    && echo "b4766a6bf2856efbcc6c3cc7d6ae9022bdc6bb36ddc1acdd92d1f1873f773f4b  /pdfium.tgz" | sha256sum -c - \
    && mkdir /pdfium && tar -xzf /pdfium.tgz -C /pdfium

FROM debian:bookworm-slim
# The Noto, Lato and Open Sans fonts are for designs (crates/pentool); DejaVu is for words on a video,
# and Noto also for captions in scripts the core has no font of its own for (Hindi, Tamil and others).
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl ffmpeg fonts-dejavu-core fonts-noto-core fonts-noto-color-emoji fonts-lato fonts-open-sans && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --home /app tara
WORKDIR /app
COPY --from=compile /tara-core /usr/local/bin/tara-core
COPY --from=pdfium /pdfium/lib/libpdfium.so /usr/local/lib/libpdfium.so
COPY config config
RUN mkdir -p /app/.data/spaces && chown -R tara /app/.data
USER tara
ENV CORE_BIND=0.0.0.0:4870 CORE_HQ_BIND=0.0.0.0:4872 ROUTING_CONFIG=config/routes.json SPACES_DIR=/app/.data/spaces FFMPEG_BIN=/usr/bin/ffmpeg PDFIUM_LIB=/usr/local/lib/libpdfium.so FFMPEG_FONT=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf
EXPOSE 4870 4872
# Asked every second while it starts, so a deploy does not wait 10 seconds for each container's first answer.
HEALTHCHECK --start-period=30s --start-interval=1s --interval=10s --timeout=3s --retries=5 CMD curl -fsS http://127.0.0.1:4870/health || exit 1
ENTRYPOINT ["tara-core"]
