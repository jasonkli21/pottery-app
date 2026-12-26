FROM golang:1.27.5-bookworm AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
RUN CGO_ENABLED=0 go build -trimpath -o /clayday .
# Keep the runtime packages visible to the image scanner. The static Go
# binary needs only roots and the specific constrained media tools.
FROM alpine:3.25
# Refresh the base packages too. Installing only the media tools can leave
# vulnerable BusyBox applets inherited from an older base image.
RUN apk upgrade --no-cache \
    && apk add --no-cache ca-certificates ffmpeg cmd:prlimit \
    && test -x /usr/bin/prlimit && test -x /usr/bin/ffmpeg && test -x /usr/bin/ffprobe
COPY --from=build /clayday /usr/local/bin/clayday
USER 65532:65532
ENTRYPOINT ["/usr/local/bin/clayday"]
