FROM ubuntu:24.04

RUN apt-get update && apt-get install -y --no-install-recommends \
    sbcl curl ca-certificates openssl libssl-dev gcc libc6-dev stockfish python3 python3-pip \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir --break-system-packages chess==2.1.0

# Ubuntu puts Stockfish in /usr/games
ENV PATH="/usr/games:${PATH}"

RUN curl -fsSO https://beta.quicklisp.org/quicklisp.lisp && \
    sbcl --non-interactive --load quicklisp.lisp \
         --eval "(quicklisp-quickstart:install)" \
         --eval "(ql-util:without-prompting (ql:add-to-init-file))"

WORKDIR /app

# .dockerignore keeps your own games, notes and keys out of the image
COPY . .

# Loads all the Lisp code and saves it as a single executable
RUN sbcl --script docker-build.lisp

# Everyone's games, bookmarks and drill progress live in /data, outside the image
RUN useradd --system --create-home chess && mkdir /data && chown chess /data
USER chess
VOLUME /data

# Hosted mode refuses to start until deploy/.env says whose sign-ins to trust.
ENV CHESS_HOSTED=1 CHESS_HOST=0.0.0.0 CHESS_DATA=/data
EXPOSE 8080
CMD ["./chess-machine"]
