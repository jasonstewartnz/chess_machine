(in-package :chess-engine)

;;; Who is asking, and where their things live.
;;;
;;; On your own computer there is one user, whose files are in chesscom_games/.
;;; With CHESS_HOSTED=1 every request must carry a Cloudflare Access token. Its email picks
;;; the user, who gets a board of their own and a folder in CHESS_DATA/users/.

(defun env (name)
  (let ((value (uiop:getenv name)))
    (and (plusp (length value)) value)))

(defun hosted-p () (equal (env "CHESS_HOSTED") "1"))

;;; ---------- boards ----------

(defstruct session
  (state (initial-board)) history moves collection (mode :game))

(defvar *session* (make-session) "The board of whoever sent this request.")
(defvar *user* nil "Email of whoever sent this request, or NIL when not hosted.")

(define-symbol-macro *current-state* (session-state *session*))
(define-symbol-macro *state-history* (session-history *session*))
(define-symbol-macro *current-game-moves* (session-moves *session*))          ; List of (from to)
(define-symbol-macro *current-pgn-collection* (session-collection *session*)) ; List of (:headers ... :moves ...)

(defvar *sessions* (make-hash-table :test #'equal))
(defvar *sessions-lock* (bordeaux-threads:make-lock "sessions"))

(defun session-for (user)
  (if user
      (bordeaux-threads:with-lock-held (*sessions-lock*)
        (or (gethash user *sessions*)
            (setf (gethash user *sessions*) (make-session))))
      *session*))

(defun set-mode (mode)
  (setf (session-mode *session*) mode
        *game-mode* mode))

;;; ---------- files ----------

(defun user-folder-name (email)
  "EMAIL as a safe folder name. Unusual characters become %XXXX, so no two emails share a folder."
  (with-output-to-string (out)
    (loop for c across email
          do (if (or (char<= #\a c #\z) (char<= #\0 c #\9) (find c "@._-"))
                 (write-char c out)
                 (format out "%~4,'0X" (char-code c))))))

(defun data-root ()
  (merge-pathnames (uiop:parse-native-namestring (or (env "CHESS_DATA") "chesscom_games") :ensure-directory t)
                   (uiop:getcwd)))

(defun user-directory ()
  "Where this user's games, analysis, bookmarks and drill progress are kept."
  (if *user*
      (merge-pathnames (uiop:parse-native-namestring (format nil "users/~A" (user-folder-name *user*)) :ensure-directory t)
                       (data-root))
      (data-root)))

(defun user-file (name)
  (merge-pathnames (uiop:parse-native-namestring name) (user-directory)))

;;; ---------- sign-in ----------
;;; Cloudflare Access signs a token for each person it lets in. The signature is checked here
;;; too, so a mistake in the Cloudflare settings can't let someone pose as another user.

(defun access-issuer () (env "CHESS_ACCESS_ISSUER"))      ; https://TEAM.cloudflareaccess.com
(defun access-audience () (env "CHESS_ACCESS_AUD"))       ; the application's Audience tag

(defun json-object (text)
  "Decodes TEXT with string keys. The default makes a new symbol for every key a stranger sends."
  (let ((cl-json:*json-identifier-name-to-lisp* #'identity)
        (cl-json:*identifier-name-to-key* #'identity))
    (cl-json:decode-json-from-string text)))

(defun field (name object) (cdr (assoc name object :test #'equal)))

(defun base64url-octets (text)
  (cl-base64:base64-string-to-usb8-array
   (concatenate 'string (substitute #\/ #\_ (substitute #\+ #\- text))
                (make-string (mod (- (length text)) 4) :initial-element #\=))))

(defun base64url-json (text)
  (json-object (sb-ext:octets-to-string (base64url-octets text) :external-format :utf-8)))

(defvar *access-keys* nil "Alist of key id to certificate (PEM).")
(defvar *access-keys-fetched* 0)
(defvar *access-lock* (bordeaux-threads:make-lock "access"))
(defvar *access-tokens* (make-hash-table :test #'equal) "Checked token -> (email . expiry).")

(defun unix-time () (- (get-universal-time) 2208988800))

(defun fetch-access-keys ()
  (let ((reply (json-object (uiop:run-program (list "curl" "-fsS" "--max-time" "10"
                                                    (format nil "~A/cdn-cgi/access/certs" (access-issuer)))
                                              :output :string))))
    (loop for cert in (field "public_certs" reply)
          collect (cons (field "kid" cert) (field "cert" cert)))))

(defun access-certificate (kid)
  "The certificate for KID. Cloudflare changes keys every few weeks, so an unknown one means
fetching them again, at most once a minute."
  (or (field kid *access-keys*)
      (when (> (- (unix-time) *access-keys-fetched*) 60)
        (setf *access-keys-fetched* (unix-time)
              *access-keys* (fetch-access-keys))
        (field kid *access-keys*))))

(defun signature-valid-p (certificate signed signature)
  "Checks an RS256 signature with the openssl command."
  (uiop:with-temporary-file (:stream cert-out :pathname cert)
    (write-string certificate cert-out)
    (finish-output cert-out)
    (uiop:with-temporary-file (:pathname sig)
      (write-byte-vector-into-file signature sig :if-exists :supersede)
      (uiop:with-temporary-file (:stream key-out :pathname key)
        (write-string (uiop:run-program (list "openssl" "x509" "-pubkey" "-noout" "-in" (uiop:native-namestring cert))
                                        :output :string)
                      key-out)
        (finish-output key-out)
        (with-input-from-string (input signed)
          (zerop (nth-value 2 (uiop:run-program (list "openssl" "dgst" "-sha256" "-verify" (uiop:native-namestring key)
                                                      "-signature" (uiop:native-namestring sig))
                                                :input input :ignore-error-status t))))))))

(defun check-token (token)
  "(email . expiry) if TOKEN is a current Access token for this app, else NIL."
  (let ((parts (uiop:split-string token :separator ".")))
    (when (and (= (length parts) 3)
               (every (lambda (c) (or (char<= #\a c #\z) (char<= #\A c #\Z) (char<= #\0 c #\9) (find c "-_."))) token))
      (destructuring-bind (header payload signature) parts
        (let* ((head (base64url-json header))
               (certificate (and (equal (field "alg" head) "RS256")
                                 (stringp (field "kid" head))
                                 (access-certificate (field "kid" head)))))
          (when (and certificate
                     (signature-valid-p certificate (format nil "~A.~A" header payload) (base64url-octets signature)))
            (let* ((claims (base64url-json payload))
                   (audience (field "aud" claims))
                   (expiry (field "exp" claims))
                   (starts (field "nbf" claims))
                   (email (field "email" claims)))
              (when (and (equal (field "iss" claims) (access-issuer))
                         (if (listp audience)
                             (member (access-audience) audience :test #'equal)
                             (equal audience (access-audience)))
                         (integerp expiry) (> expiry (unix-time))
                         (or (null starts) (and (integerp starts) (<= starts (+ (unix-time) 60))))
                         (stringp email) (< 2 (length email) 200) (find #\@ email))
                (cons (string-downcase email) expiry)))))))))

(defun signed-in-user (token)
  "The email in a valid Access token, or NIL."
  (when (and token (< (length token) 8000))
    (bordeaux-threads:with-lock-held (*access-lock*)
      (let ((known (gethash token *access-tokens*)))
        (unless known
          (setf known (handler-case (check-token token)
                        (error (e)
                          (format *error-output* "Couldn't check a sign-in: ~A~%" (type-of e))
                          nil)))
          (when known
            (when (> (hash-table-count *access-tokens*) 500) (clrhash *access-tokens*))
            (setf (gethash token *access-tokens*) known)))
        (and known (> (cdr known) (unix-time)) (car known))))))

;;; ---------- every request ----------

(defclass chess-acceptor (hunchentoot:easy-acceptor) ())

(defparameter *max-body* (* 5 1024 1024))
(defparameter *security-headers*
  '(("X-Content-Type-Options" . "nosniff")
    ("Referrer-Policy" . "same-origin")
    ;; Only this app's own scripts run, and a chat key can only be sent to Anthropic.
    ("Content-Security-Policy" . "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https://upload.wikimedia.org; connect-src 'self' https://api.anthropic.com; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")))

(defun refuse (status message)
  (setf (hunchentoot:return-code*) status
        (hunchentoot:content-type*) "text/plain; charset=utf-8")
  (hunchentoot:abort-request-handler message))

(defun reject-bad-request (request)
  "Refuses changes sent from another website, and bodies too large for this server."
  (let ((length (hunchentoot:header-in :content-length request)))
    (unless (member (hunchentoot:request-method request) '(:get :head))
      (when (member (hunchentoot:header-in :sec-fetch-site request) '("cross-site" "same-site") :test #'equal)
        (refuse 403 "That request came from another website."))
      (when (or (hunchentoot:header-in :transfer-encoding request)
                (> (or (and length (parse-integer length :junk-allowed t)) 0) *max-body*))
        (refuse 413 "That's too large.")))))

(defmethod hunchentoot:acceptor-dispatch-request :around ((acceptor chess-acceptor) request)
  (loop for (name . value) in *security-headers*
        do (setf (hunchentoot:header-out name) value))
  (if (hosted-p)
      (let ((*user* (signed-in-user (hunchentoot:header-in :cf-access-jwt-assertion request))))
        (unless *user* (refuse 403 "Please sign in."))
        (reject-bad-request request)
        (let* ((*session* (session-for *user*))
               (*game-mode* (session-mode *session*)))
          (call-next-method)))
      (let ((*game-mode* (session-mode *session*)))
        (call-next-method))))
