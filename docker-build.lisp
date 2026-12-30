(require :asdf)

#-quicklisp
(let ((quicklisp-init (merge-pathnames "quicklisp/setup.lisp"
                                       (user-homedir-pathname))))
  (when (probe-file quicklisp-init)
    (load quicklisp-init)))

;; 1. Load dependencies
(ql:quickload '(:hunchentoot :cl-json :alexandria :trivial-backtrace :usocket))

;; 2. Load our project
(asdf:load-asd (merge-pathnames "engine/chess-engine.asd" *default-pathname-defaults*))
(asdf:load-system :chess-engine)

;; 3. Define the entry point
(defun main ()
  (handler-case
      (progn
        (chess-engine:start-server :port 8080)
        ;; Keep the process alive forever in the foreground
        (loop (sleep 60)))
    (condition (c)
      (format t "Fatal error: ~A~%" c)
      (uiop:quit 1))))

;; 4. Dump the image (this creates the standalone binary)
(sb-ext:save-lisp-and-die "chess-machine"
                          :toplevel #'main
                          :executable t)
