(in-package :chess-engine)

;;; Imports chess.com games: download, analyze, then the review pages have data. Evaluated
;;; positions are cached, so a repeat or restart is quick. On the hosted server one import runs
;;; at a time, on one engine thread, so the server stays responsive. On your own computer it
;;; gets every game, like running the scripts without options.

(defstruct job user username times limit folder (stage :waiting) message)

(defvar *jobs* nil "Newest first; at most one per user.")
(defvar *jobs-lock* (bordeaux-threads:make-lock "imports"))
(defvar *import-thread* nil)

(defparameter *time-controls* '("rapid" "blitz" "bullet" "daily"))
(defparameter *max-import* 5000)
(defparameter *import-time-limit* (* 6 60 60) "Seconds before an import is stopped.")

(defun job-for (user)
  (bordeaux-threads:with-lock-held (*jobs-lock*)
    (find user *jobs* :key #'job-user :test #'equal)))

(defun job-active-p (job)
  (and job (member (job-stage job) '(:waiting :downloading :analyzing))))

(defun username-p (name)
  (and (stringp name) (<= 2 (length name) 50)
       (alphanumericp (char name 0))
       (every (lambda (c) (and (< (char-code c) 128) (or (alphanumericp c) (find c "_-")))) name)))

(defun job-log (job) (merge-pathnames "import.log" (job-folder job)))

(defun run-script (job script &rest arguments)
  "Runs scripts/SCRIPT with its output in the user's import.log. True if it succeeded."
  (let ((log (job-log job)))
    (ensure-directories-exist log)
    (zerop (nth-value 2 (uiop:run-program
                         (append (when (hosted-p) (list "timeout" (princ-to-string *import-time-limit*)))    ; not on a Mac
                                 (list "nice" "python3" "-u"
                                       (uiop:native-namestring (merge-pathnames (format nil "scripts/~A" script) (uiop:getcwd))))
                                 arguments)
                         :output log :if-output-exists :supersede :error-output :output :ignore-error-status t)))))

(defun last-line (job)
  "The latest progress the running script printed."
  (let ((log (job-log job)))
    (when (probe-file log)
      (let ((lines (remove "" (mapcar (lambda (x) (string-trim " " x))
                                      (uiop:split-string (read-file-into-string log) :separator '(#\Newline #\Return)))
                           :test #'string=)))
        (car (last lines))))))

(defun own-player ()
  "On your own computer, whose games are here: the name of the only .jsonl file, or NIL."
  (let ((files (directory (merge-pathnames "*.jsonl" (data-root)))))
    (when (and files (null (rest files)))
      (pathname-name (first files)))))

(defun saved-player ()
  "The chess.com name this user's games belong to, or NIL. It is the first thing in their
review data, so it is also right for games copied here by send_to_server.py."
  (let ((path (user-file "analysis/review-data.js")) (start "window.REVIEW_DATA={\"user\":\""))
    (when (probe-file path)
      (with-open-file (in path :external-format :utf-8)
        (let* ((text (make-string 120)) (text (subseq text 0 (read-sequence text in)))
               (from (length start))
               (to (and (eql (mismatch start text) from) (position #\" text :start from)))
               (name (and to (subseq text from to))))
          (and (username-p name) name))))))

(defun player-folder (job)
  (merge-pathnames (uiop:parse-native-namestring (format nil "games/~A" (job-username job)) :ensure-directory t)
                   (job-folder job)))

(defun run-job (job)
  (let* ((folder (job-folder job))
         (games (if (hosted-p) (player-folder job) folder)))
    (flet ((run (stage script &rest arguments)
             (setf (job-stage job) stage)
             (or (apply #'run-script job script arguments)
                 (progn (setf (job-message job) (last-line job) (job-stage job) :failed) nil)))
           (path (x) (uiop:native-namestring x)))
      (and (apply #'run :downloading "chesscom_download.py" (job-username job) "-o" (path games)
                  (when (hosted-p)
                    (list "--max-games" (princ-to-string (job-limit job))
                          "--tc" (format nil "~{~A~^,~}" (job-times job)))))
           (apply #'run :analyzing "analyze_games.py" "--user" (job-username job)
                  "--games-dir" (path games) "--out-dir" (path (merge-pathnames "analysis/" folder))
                  (when (hosted-p) (list "--workers" "1")))
           (setf (job-message job) nil (job-stage job) :done)))))

(defun import-loop ()
  (loop
    (let ((job (bordeaux-threads:with-lock-held (*jobs-lock*)
                 (or (find :waiting *jobs* :key #'job-stage :from-end t)
                     (setf *import-thread* nil)))))    ; the next request starts a new one
      (unless job (return))
      (handler-case (run-job job)
        (error (e)
          (format *error-output* "Import failed: ~A~%" e)
          (setf (job-message job) "Something went wrong on the server." (job-stage job) :failed))))))

(defun add-job (job)
  "Queues JOB, unless its user already has one running."
  (bordeaux-threads:with-lock-held (*jobs-lock*)
    (let ((old (find (job-user job) *jobs* :key #'job-user :test #'equal)))
      (unless (job-active-p old)
        (setf *jobs* (cons job (remove old *jobs*)))
        (unless *import-thread*
          (setf *import-thread* (bordeaux-threads:make-thread #'import-loop :name "imports")))
        job))))

(defun job-status (job)
  (if (null job)
      `((:stage . "none") (:username . ,(if (hosted-p) (saved-player) (own-player))))
      `((:stage . ,(string-downcase (symbol-name (job-stage job))))
        (:username . ,(job-username job))
        (:ahead . ,(bordeaux-threads:with-lock-held (*jobs-lock*)
                     (if (eq (job-stage job) :waiting)
                         (count-if #'job-active-p (rest (member job *jobs*)))
                         0)))
        (:message . ,(or (job-message job) (and (job-active-p job) (last-line job)))))))

(hunchentoot:define-easy-handler (import-handler :uri "/api/import") ()
  (setf (hunchentoot:content-type*) "application/json"
        (hunchentoot:header-out "Cache-Control") "private, no-store")
  (cond
    ((eq (hunchentoot:request-method*) :get)
     (cl-json:encode-json-to-string (job-status (job-for *user*))))
    ((not (json-post-p)) (chat-error 415 "Send a JSON POST request."))
    (t
     (let* ((ask (handler-case (json-object (hunchentoot:raw-post-data :force-text t)) (error () nil)))
            (ask (and (consp ask) (every #'consp ask) ask))
            (name (or (and (not (hosted-p)) (own-player)) (field "username" ask)))
            (times (field "times" ask)) (limit (field "limit" ask)))
       (cond
         ((not (username-p name)) (chat-error 400 "That doesn't look like a chess.com username."))
         ((and (hosted-p) (not (and (consp times) (subsetp times *time-controls* :test #'equal))))
          (chat-error 400 "Pick at least one time control."))
         ((and (hosted-p) (not (and (integerp limit) (<= 1 limit *max-import*))))
          (chat-error 400 (format nil "Choose between 1 and ~D games." *max-import*)))
         ((add-job (make-job :user *user* :username (string-downcase name) :times (and (hosted-p) (remove-duplicates times :test #'equal))
                             :limit limit :folder (user-directory)))
          (cl-json:encode-json-to-string (job-status (job-for *user*))))
         (t (chat-error 409 "Your last import is still running.")))))))
