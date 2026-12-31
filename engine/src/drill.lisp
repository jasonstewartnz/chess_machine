(in-package :chess-engine)

;;; Drill progress and bookmarks, kept in the project so they survive browser resets.

(defun saved-json (name)
  "Serves chesscom_games/NAME on GET and replaces it on POST.
Like /chat: no CORS headers and JSON only, so other websites can't write here."
  (setf (hunchentoot:content-type*) "application/json")
  (let ((path (merge-pathnames (format nil "chesscom_games/~A" name) *default-pathname-defaults*)))
    (cond
      ((eq (hunchentoot:request-method*) :get)
       (if (probe-file path) (read-file-into-byte-vector path) "{}"))
      ((not (json-post-p))
       (chat-error 415 "Send a JSON POST request."))
      (t
       (let ((temp (make-pathname :type "tmp" :defaults path)))
         (ensure-directories-exist path)
         (write-byte-vector-into-file (hunchentoot:raw-post-data :force-binary t) temp :if-exists :supersede)
         (uiop:rename-file-overwriting-target temp path)
         "{\"saved\":true}")))))

(hunchentoot:define-easy-handler (drill-progress-handler :uri "/drill-progress") ()
  (saved-json "drill-progress.json"))

(hunchentoot:define-easy-handler (bookmarks-handler :uri "/api/bookmarks") ()
  (saved-json "bookmarks.json"))
