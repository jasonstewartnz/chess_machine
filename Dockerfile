# 1. Use the official SBCL image
FROM daewok/sbcl:latest

# 2. Install Stockfish and curl
RUN apt-get update && apt-get install -y \
    stockfish \
    curl \
    && rm -rf /var/lib/apt/lists/*

# 3. Install Quicklisp
RUN curl -O https://beta.quicklisp.org/quicklisp.lisp && \
    sbcl --non-interactive --load quicklisp.lisp \
         --eval "(quicklisp-quickstart:install)" \
         --eval "(ql-util:without-prompting (ql:add-to-init-file))"

WORKDIR /app

# 4. Copy the project files
# (.dockerignore handles skipping the Mac binaries and git junk)
COPY . .

# 5. Build the standalone Linux binary
# This loads all Lisp code and "dumps" it into a single executable
RUN sbcl --script docker-build.lisp

# Listen outside the container (start-server defaults to localhost only)
ENV CHESS_HOST=0.0.0.0

# 5. Expose port 8080 for the Hunchentoot server
EXPOSE 8080

# 6. Set the command to run our compiled binary
# It will look for Stockfish in the system PATH if it's not in /bin
CMD ["./chess-machine"]
