# Context contains only unpacked, verified release packages under linux-ARCH/.
FROM alpine:3.24
RUN apk add --no-cache ca-certificates tzdata curl
ARG TARGETARCH
ARG REVISION
LABEL org.opencontainers.image.source="https://github.com/marloweeeeeee/pianke-app" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      org.opencontainers.image.revision=${REVISION}
COPY --chmod=0755 linux-${TARGETARCH}/pianke /usr/local/bin/pianke
COPY linux-${TARGETARCH}/licenses/ /licenses/dependencies/
COPY linux-${TARGETARCH}/*LICENSE* linux-${TARGETARCH}/THIRD_PARTY.md linux-${TARGETARCH}/fonts-OFL.txt /licenses/
USER 10001:10001
ENTRYPOINT ["pianke"]
CMD ["-data","/data","-listen","0.0.0.0"]
