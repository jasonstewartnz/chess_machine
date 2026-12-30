(in-package :chess-engine)

;;; Stockfish UCI Bridge
;;; Manages a background Stockfish process and communicates via UCI protocol.

(defvar *stockfish-process* nil)

(defun get-stockfish-path ()
  "Resolves the stockfish binary path based on environment."
  (let* ((base (uiop:pathname-parent-directory-pathname (asdf:system-source-directory :chess-engine)))
         (paths (list
                 (merge-pathnames "bin/stockfish" base) ; Docker/Linux default
                 (merge-pathnames "bin/stockfish/stockfish-macos-m1-apple-silicon" base) ; Mac M1
                 (merge-pathnames "bin/stockfish/stockfish" base)))) ; Other
    (or (find-if #'uiop:file-exists-p paths)
        "stockfish"))) ; Fallback to system PATH

(defun start-stockfish ()
  "Launches the Stockfish process."
  (unless (and *stockfish-process* (uiop:process-alive-p *stockfish-process*))
    (let ((exe (namestring (get-stockfish-path))))
      (setf *stockfish-process* 
            (uiop:launch-program exe
                                 :input :stream
                                 :output :stream
                                 :error-output :output))
      (write-uci-line "uci")
      (wait-for-uci-response "uciok"))))

(defun stop-stockfish ()
  (when (and *stockfish-process* (uiop:process-alive-p *stockfish-process*))
    (write-uci-line "quit")
    (uiop:wait-process *stockfish-process*)
    (setf *stockfish-process* nil)))

(defun write-uci-line (line)
  (let ((stream (uiop:process-info-input *stockfish-process*)))
    (format stream "~A~%" line)
    (finish-output stream)))

(defun read-uci-line ()
  (read-line (uiop:process-info-output *stockfish-process*) nil))

(defun wait-for-uci-response (target)
  (loop for line = (read-uci-line)
        while line
        until (alexandria:starts-with-subseq target line)
        collect line))

(defvar *stockfish-lock* (bordeaux-threads:make-lock "stockfish")
  "One engine process serves every request, so requests take turns.")

(defun parse-score (tokens)
  "Score in an info line for the side to move: centipawns, or +-(10000 - moves to mate)."
  (let ((score (member "score" tokens :test #'string=)))
    (when score
      (let ((value (parse-integer (third score))))
        (cond ((string= (second score) "cp") value)
              ((plusp value) (- 10000 value))
              (t (- (+ 10000 value))))))))

(defun analyze-position (fen &key (depth 15))
  "Sends a position to Stockfish. Returns the score from White's point of view,
the best move and the expected line."
  (bordeaux-threads:with-lock-held (*stockfish-lock*)
    (start-stockfish)
    (write-uci-line (format nil "position fen ~A" fen))
    (write-uci-line (format nil "go depth ~A" depth))
    (let ((sign (if (string= (second (uiop:split-string fen)) "b") -1 1))
          (score nil)
          (pv nil)
          (best-move nil))
      (loop for line = (read-uci-line)
            while line
            do (let ((tokens (uiop:split-string line)))
                 (cond
                   ((and (string= (first tokens) "info")
                         (not (search "bound" line))
                         (parse-score tokens))
                    (setf score (* sign (parse-score tokens))
                          pv (format nil "~{~A~^ ~}" (rest (member "pv" tokens :test #'string=)))))
                   ((string= (first tokens) "bestmove")
                    (unless (string= (second tokens) "(none)")
                      (setf best-move (second tokens)))
                    (return)))))
      (list :score score :best-move best-move :pv pv))))
