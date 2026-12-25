FROM golang:1.27.5-bookworm AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
RUN CGO_ENABLED=0 go build -trimpath -o /clayday .
FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates ffmpeg util-linux && rm -rf /var/lib/apt/lists/*
COPY --from=build /clayday /usr/local/bin/clayday
USER 65532:65532
ENTRYPOINT ["/usr/local/bin/clayday"]
