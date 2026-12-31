(in-package :chess-engine)

;;; Claude API proxy
;;; Forwards the review page's chat requests, adding the API key from the environment
;;; so it never reaches the browser. The page runs the tool loop (frontend/chat.js).

;; Hosted, everyone uses their own key and their browser calls the API directly, so the key
;; never comes here. This server's key, if it has one, is for its owner on localhost only.
(defun chat-ready-p ()
  (and (not (hosted-p)) (plusp (length (uiop:getenv "ANTHROPIC_API_KEY")))))

;; The key goes in through a file descriptor, not an argument, so it isn't visible in `ps`.
(defparameter *claude-request-script*
  "curl -sS --max-time 180 -o \"$2\" -w '%{http_code}' \\
  -H @/dev/fd/3 -H 'content-type: application/json' -H 'anthropic-version: 2026-10-21' \\
  --data-binary @\"$1\" \"${ANTHROPIC_BASE_URL:-https://api.anthropic.com}/v1/messages\" 3<<EOF
x-api-key: $ANTHROPIC_API_KEY
EOF
")

(defun call-claude (body)
  "POSTs BODY (octets) to the Messages API. Returns HTTP status and response octets;
status is NIL if the API couldn't be reached."
  (uiop:with-temporary-file (:pathname in)
    (uiop:with-temporary-file (:pathname out)
      (write-byte-vector-into-file body in :if-exists :supersede)
      (let* ((printed (uiop:run-program (list "/bin/sh" "-c" *claude-request-script* "sh"
                                              (uiop:native-namestring in) (uiop:native-namestring out))
                                        :output :string :ignore-error-status t))
             (status (parse-integer printed :junk-allowed t)))
        (if (and status (plusp status))
            (values status (read-file-into-byte-vector out))
            (values nil nil))))))

(defun json-post-p ()
  (and (eq (hunchentoot:request-method*) :post)
       (starts-with-subseq "application/json" (or (hunchentoot:header-in* :content-type) ""))))

(defun chat-error (status message)
  (setf (hunchentoot:return-code*) status)
  (cl-json:encode-json-to-string `((:error . ((:message . ,message))))))

;; No CORS headers here, and JSON is required: together these stop other websites
;; from spending the API key through a request to localhost.
(hunchentoot:define-easy-handler (chat-handler :uri "/api/chat") ()
  (setf (hunchentoot:content-type*) "application/json")
  (cond
    ((eq (hunchentoot:request-method*) :get)
     (cl-json:encode-json-to-string `((:ready . ,(chat-ready-p)))))
    ((not (json-post-p))
     (chat-error 415 "Send a JSON POST request."))
    ((not (chat-ready-p))
     (chat-error 503 "ANTHROPIC_API_KEY is not set. Set it and restart the server."))
    (t
     (multiple-value-bind (status body)
         (call-claude (hunchentoot:raw-post-data :force-binary t))
       (cond (status
              (setf (hunchentoot:return-code*) status)
              body)
             (t (chat-error 502 "Couldn't reach the Claude API, or it took longer than 3 minutes.")))))))
