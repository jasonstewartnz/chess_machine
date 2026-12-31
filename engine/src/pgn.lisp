(in-package :chess-engine)

;;; PGN Parsing Logic
;;; This module converts Standard Algebraic Notation (SAN) moves into square indices.

(defun parse-san-move (state san)
  "Convert a SAN string (e.g., 'Nf3', 'e8=N', 'O-O') into a list (from to [promotion])."
  (let ((clean-san (remove-if (lambda (c) (member c '(#\+ #\# #\! #\?))) san)))
    (cond
      ((string= clean-san "O-O") 
       (let ((rank (if (eq (game-state-active-color state) :white) 7 0)))
         (list (make-sq 4 rank) (make-sq 6 rank))))
      ((string= clean-san "O-O-O")
       (let ((rank (if (eq (game-state-active-color state) :white) 7 0)))
         (list (make-sq 4 rank) (make-sq 2 rank))))
      (t 
       (parse-regular-san state clean-san)))))

(defun parse-regular-san (state san)
  "Handles non-castling SAN moves like e4, Nf3, exd5."
  (let* ((color (game-state-active-color state))
         (type (identify-piece-type san))
         (to-sq (identify-target-square san))
         (disambiguation (identify-disambiguation san type)))
    ;; Find all pieces of TYPE and COLOR that can legally move to TO-SQ
    (let ((candidates (find-candidates state type color to-sq disambiguation)))
      (if (= (length candidates) 1)
          (list* (first candidates) to-sq
                 (let ((promoted (position #\= san)))
                   (when promoted
                     (list (identify-piece-type (subseq san (1+ promoted)))))))
          (error "Ambiguous or illegal SAN move: ~A" san)))))

(defun identify-piece-type (san)
  (case (char san 0)
    (#\N :knight)
    (#\B :bishop)
    (#\R :rook)
    (#\Q :queen)
    (#\K :king)
    (t :pawn)))

(defun identify-target-square (san)
  "Target square is the first occurrence of file+rank (e.g., e4) that isn't the disambiguation."
  ;; Target square in SAN is almost always the last 2 characters before any promotion/check marks
  (let* ((clean (remove-if (lambda (c) (member c '(#\+ #\# #\! #\? #\= #\Q #\R #\B #\N))) 
                           (subseq san (if (upper-case-p (char san 0)) 1 0))))
         (len (length clean)))
    (parse-algebraic (subseq clean (- len 2)))))

(defun parse-algebraic (coord)
  "Convert 'e4' to index."
  (let ((file (- (char-code (char coord 0)) (char-code #\a)))
        (rank (- 8 (digit-char-p (char coord 1)))))
    (make-sq file rank)))

(defun identify-disambiguation (san type)
  "Extract file or rank disambiguation (e.g., 'Nbd2' -> #\b)."
  (if (eq type :pawn)
      (if (find #\x san) (char san 0) nil)
      (let ((part (subseq san 1 (- (length san) 2))))
        (let ((dis (remove #\x part)))
          (if (string= dis "") nil dis)))))

(defun find-candidates (state type color to-sq disambiguation)
  (let ((results nil))
    (loop for i from 0 to 63
          for p = (aref (game-state-board state) i)
          do (when (and p (eq (piece-color p) color) (eq (piece-type p) type))
               (let ((legal (legal-moves state i)))
                 (when (and (member to-sq legal)
                            (matches-disambiguation i disambiguation))
                   (push i results)))))
    results))

(defun matches-disambiguation (sq dis)
  (if (or (null dis) (and (stringp dis) (= (length dis) 0)))
      t
      ;; Usually a file or a rank, but both when three pieces could move there (Qh4e1)
      (every (lambda (char)
               (if (digit-char-p char)
                   (= (sq-y sq) (- 8 (digit-char-p char)))
                   (= (sq-x sq) (- (char-code char) (char-code #\a)))))
             (string dis))))

(defun parse-pgn-game (pgn-string)
  "Parses a full PGN string and returns a list of (from to [promotion]) moves."
  (let* ((headers (extract-pgn-headers pgn-string))
         (fen (cdr (assoc :FEN headers)))
         (clean-pgn (strip-pgn-annotations pgn-string))
         (tokens (split-sequence:split-sequence #\Space clean-pgn))
         (move-texts (remove-if (lambda (tok) 
                                  (or (string= tok "") 
                                      (digit-char-p (char tok 0))
                                      (string= tok "1-0") (string= tok "0-1") (string= tok "1/2-1/2") (string= tok "*")))
                                tokens))
         (temp-state (if fen (parse-fen fen) (initial-board)))
         (all-moves nil))
    (dolist (san move-texts)
      (let ((m (parse-san-move temp-state san)))
        (push m all-moves)
        (apply-move temp-state m)))
    (reverse all-moves)))

(defun strip-pgn-annotations (pgn)
  "Removes headers [..] and comments {..} from PGN string."
  (let ((out "")
        (in-header nil)
        (in-comment nil))
    (loop for c across pgn
          do (cond
               ((char= c #\[) (setf in-header t))
               ((char= c #\]) (setf in-header nil))
               ((char= c #\{) (setf in-comment t))
               ((char= c #\}) (setf in-comment nil))
               ((and (not in-header) (not in-comment))
                (setf out (concatenate 'string out (string c))))))
    (substitute #\Space #\Newline out)))

(defun parse-pgn-collection (pgn-string)
  "Splits a multi-game PGN string into individual games."
  (let ((games nil)
        (current-game ""))
    (dolist (line (split-sequence:split-sequence #\Newline pgn-string))
      (if (and (not (string= current-game ""))
               (alexandria:starts-with-subseq "[Event " line))
          (progn
            (push (parse-single-game current-game) games)
            (setf current-game line))
          (setf current-game (concatenate 'string current-game (string #\Newline) line))))
    (when (not (string= current-game ""))
      (push (parse-single-game current-game) games))
    (reverse games)))

(defun parse-single-game (pgn-text)
  "Extracts headers and moves from a single PGN game block."
  (let ((headers (extract-pgn-headers pgn-text))
        (moves (parse-pgn-game pgn-text)))
    `((:headers . ,headers)
      (:moves . ,moves))))

(defun extract-pgn-headers (pgn-text)
  "Simple regex-free header extraction."
  (let ((headers nil))
    (dolist (line (split-sequence:split-sequence #\Newline pgn-text))
      (when (and (> (length line) 0) (char= (char line 0) #\[))
        (let* ((space-idx (position #\Space line))
               (key (subseq line 1 space-idx))
               (val (subseq line (+ space-idx 2) (- (length line) 2))))
          (push (cons (intern (string-upcase key) :keyword) val) headers))))
    headers))

(defun apply-move (state move)
  "Play a parsed MOVE, a list (from to [promotion]), on STATE."
  (destructuring-bind (from to &optional (promotion :queen)) move
    (or (make-move state from to promotion)
        (error "Illegal move: ~A~A" (sq-to-algebraic from) (sq-to-algebraic to)))))

(defun move-to-san (state move)
  "SAN for MOVE, a list (from to [promotion]), which must be legal on STATE."
  (destructuring-bind (from to &optional promotion) move
    (let* ((type (piece-type (get-piece state from)))
           ;; Moves made on the board promote to a queen without saying so.
           (promotion (or promotion (and (eq type :pawn) (member (sq-y to) '(0 7)) :queen)))
           (color (piece-color (get-piece state from)))
           (capture (or (get-piece state to)
                        (and (eq type :pawn) (/= (sq-x from) (sq-x to)))))
           (rivals (remove from (find-candidates state type color to nil)))
           (after (copy-state state)))
      (apply-move after move)
      (format nil "~A~A"
              (if (and (eq type :king) (= (abs (- from to)) 2))
                  (if (> to from) "O-O" "O-O-O")
                  (format nil "~A~A~A~A~@[=~A~]"
                          (piece-letter type)
                          (cond ((eq type :pawn) (if capture (subseq (sq-to-algebraic from) 0 1) ""))
                                ((null rivals) "")
                                ((notany (lambda (r) (= (sq-x r) (sq-x from))) rivals)
                                 (subseq (sq-to-algebraic from) 0 1))
                                ((notany (lambda (r) (= (sq-y r) (sq-y from))) rivals)
                                 (subseq (sq-to-algebraic from) 1))
                                (t (sq-to-algebraic from)))
                          (if capture "x" "")
                          (sq-to-algebraic to)
                          (when promotion (piece-letter promotion))))
              (case (get-game-status after) (:check "+") (:checkmate "#") (t ""))))))

(defun piece-letter (type)
  (ecase type (:pawn "") (:knight "N") (:bishop "B") (:rook "R") (:queen "Q") (:king "K")))

(defun moves-to-san (moves)
  "SAN for a game's parsed moves, from the starting position."
  (let ((*game-mode* :game)
        (state (initial-board)))
    (loop for move in moves
          collect (move-to-san state move)
          do (apply-move state move))))

(defun uci-line-to-san (fen line)
  "Converts an engine line such as \"e2e4 e7e5\" to a list of SAN moves."
  (let ((*game-mode* :game)
        (state (parse-fen fen)))
    (loop for uci in (remove "" (uiop:split-string line) :test #'string=)
          for move = (list* (parse-algebraic (subseq uci 0 2))
                            (parse-algebraic (subseq uci 2 4))
                            (when (> (length uci) 4)
                              (list (identify-piece-type (string-upcase (subseq uci 4))))))
          collect (move-to-san state move)
          do (apply-move state move))))
