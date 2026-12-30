(in-package :chess-engine)

;;; Drill progress, kept in the project so it survives browser resets.

(defun drill-progress-path ()
  (merge-pathnames "chesscom_games/drill-progress.json" *default-pathname-defaults*))

;; Like /chat: no CORS headers and JSON only, so other websites can't write here.
(hunchentoot:define-easy-handler (drill-progress-handler :uri "/drill-progress") ()
  (setf (hunchentoot:content-type*) "application/json")
  (let ((path (drill-progress-path)))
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
