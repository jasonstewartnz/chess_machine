(in-package :chess-engine)

(defvar *acceptor* nil)

(defun handle-cors ()
  (when (hosted-p) (return-from handle-cors))    ; other websites have no business here
  (setf (hunchentoot:header-out "Access-Control-Allow-Origin") "*")
  (setf (hunchentoot:header-out "Access-Control-Allow-Methods") "GET, POST, OPTIONS")
  (setf (hunchentoot:header-out "Access-Control-Allow-Headers") "Content-Type, Accept"))

;; Top-level handlers
(hunchentoot:define-easy-handler (state-handler :uri "/state") ()
  (handle-cors)
  (setf (hunchentoot:content-type*) "application/json")
  (let ((state-alist (game-state-to-alist *current-state*)))
    (push `(:status . ,(string-downcase (symbol-name (get-game-status *current-state*)))) state-alist)
    (cl-json:encode-json-to-string state-alist)))
  
(hunchentoot:define-easy-handler (move-handler :uri "/move") (from to)
  (handle-cors)
  (setf (hunchentoot:content-type*) "application/json")
  (when (eq (hunchentoot:request-method*) :options)
    (return-from move-handler ""))
    
  (if (and from to)
      (let* ((from-sq (parse-integer from))
             (to-sq (parse-integer to))
             (is-legal (member to-sq (legal-moves *current-state* from-sq))))
        (if is-legal
            (let ((san (move-to-san *current-state* (list from-sq to-sq)))
                  (old-state (copy-state *current-state*)))
              (make-move *current-state* from-sq to-sq)
              (push old-state *state-history*)
              (let ((state-alist (game-state-to-alist *current-state*)))
                (push `(:status . ,(string-downcase (symbol-name (get-game-status *current-state*)))) state-alist)
                (cl-json:encode-json-to-string 
                 `((:success . t)
                   (:san . ,san)
                   (:state . ,state-alist)))))
            (cl-json:encode-json-to-string '((:success . nil)))))
      (cl-json:encode-json-to-string '((:error . "Missing from or to parameters")))))
      
(hunchentoot:define-easy-handler (reset-handler :uri "/reset") ()
  (handle-cors)
  (setf (hunchentoot:content-type*) "application/json")
  (when (eq (hunchentoot:request-method*) :options)
    (return-from reset-handler ""))
  (setf *current-state* (initial-board))
  (setf *state-history* nil)
  ;; (init-new-game-log)
  (let ((state-alist (game-state-to-alist *current-state*)))
    (push `(:status . ,(string-downcase (symbol-name (get-game-status *current-state*)))) state-alist)
    (cl-json:encode-json-to-string state-alist)))

(hunchentoot:define-easy-handler (undo-handler :uri "/undo") ()
  (handle-cors)
  (setf (hunchentoot:content-type*) "application/json")
  (when (eq (hunchentoot:request-method*) :options)
    (return-from undo-handler ""))
  
  (when *state-history*
    (setf *current-state* (pop *state-history*)))
    
  (let ((state-alist (game-state-to-alist *current-state*)))
    (push `(:status . ,(string-downcase (symbol-name (get-game-status *current-state*)))) state-alist)
    (cl-json:encode-json-to-string `((:success . t) (:state . ,state-alist)))))
;; Mode management endpoints
(hunchentoot:define-easy-handler (set-mode-handler :uri "/set-mode") (mode)
  (handle-cors)
  (setf (hunchentoot:content-type*) "application/json")
  (when (eq (hunchentoot:request-method*) :options)
    (return-from set-mode-handler ""))
  (cond ((string= mode "game")
         (set-mode :game))
        ((string= mode "explore")
         (set-mode :explore))
        (t (return-from set-mode-handler
             (cl-json:encode-json-to-string '((:error . "Invalid mode"))))))
  (cl-json:encode-json-to-string `((:success . t) (:mode . ,(string-downcase (symbol-name *game-mode*))))))

;; Place a piece at a specific square (explore mode only)
(hunchentoot:define-easy-handler (place-piece-handler :uri "/place-piece") (sq color type)
  (handle-cors)
  (setf (hunchentoot:content-type*) "application/json")
  (when (eq (hunchentoot:request-method*) :options)
    (return-from place-piece-handler ""))
  (if (eq *game-mode* :explore)
      (let ((sq-num (parse-integer sq))
            (piece-color (if (string= (string-downcase color) "white") :white :black))
            (piece-type (case (string-downcase type)
                          ("pawn" :pawn)
                          ("knight" :knight)
                          ("bishop" :bishop)
                          ("rook" :rook)
                          ("queen" :queen)
                          ("king" :king)
                          (t nil))))
        (if piece-type
            (progn
              (setf (aref (game-state-board *current-state*) sq-num)
                    (make-piece :color piece-color :type piece-type))
              (cl-json:encode-json-to-string '((:success . t))))
            (cl-json:encode-json-to-string '((:error . "Invalid piece type")))))
      (cl-json:encode-json-to-string '((:error . "Not in explore mode")))))

;; Remove a piece from a square (explore mode only)
(hunchentoot:define-easy-handler (remove-piece-handler :uri "/remove-piece") (sq)
  (handle-cors)
  (setf (hunchentoot:content-type*) "application/json")
  (when (eq (hunchentoot:request-method*) :options)
    (return-from remove-piece-handler ""))
  (if (eq *game-mode* :explore)
      (let ((sq-num (parse-integer sq)))
        (setf (aref (game-state-board *current-state*) sq-num) nil)
        (cl-json:encode-json-to-string '((:success . t))))
      (cl-json:encode-json-to-string '((:error . "Not in explore mode")))))

;; Clear board (explore mode only)
(hunchentoot:define-easy-handler (clear-board-handler :uri "/clear-board") ()
  (handle-cors)
  (setf (hunchentoot:content-type*) "application/json")
  (when (eq (hunchentoot:request-method*) :options)
    (return-from clear-board-handler ""))
  (if (eq *game-mode* :explore)
      (progn
        (setf (game-state-board *current-state*) (make-array 64 :initial-element nil))
        (cl-json:encode-json-to-string '((:success . t))))
      (cl-json:encode-json-to-string '((:error . "Not in explore mode")))))


(hunchentoot:define-easy-handler (move-piece-explore-handler :uri "/move-piece-explore") (from to)
  (handle-cors)
  (setf (hunchentoot:content-type*) "application/json")
  (when (eq (hunchentoot:request-method*) :options)
    (return-from move-piece-explore-handler ""))
  (if (and from to)
      (let ((from-sq (parse-integer from))
            (to-sq (parse-integer to)))
        (if (and (eq *game-mode* :explore) (>= from-sq 0) (< from-sq 64) (>= to-sq 0) (< to-sq 64))
            (let ((piece (aref (game-state-board *current-state*) from-sq)))
              (setf (aref (game-state-board *current-state*) from-sq) nil)
              (setf (aref (game-state-board *current-state*) to-sq) piece)
              (cl-json:encode-json-to-string '((:success . t))))
            (cl-json:encode-json-to-string '((:error . "Not in explore mode or out of bounds")))))
      (cl-json:encode-json-to-string '((:error . "Missing from or to parameters")))))

(hunchentoot:define-easy-handler (load-pgn-handler :uri "/load-pgn") ()
  (handle-cors)
  (setf (hunchentoot:content-type*) "application/json")
  (let* ((raw-body (hunchentoot:raw-post-data :force-text t))
         (collection (parse-pgn-collection raw-body)))
    (setf *current-pgn-collection* collection)
    (setf *current-game-moves* nil)
    (cl-json:encode-json-to-string 
     `((:success . t) 
       (:games . ,(loop for game in collection 
                        for i from 0
                        collect `((:index . ,i) 
                                  (:headers . ,(cdr (assoc :headers game))))))))))

(hunchentoot:define-easy-handler (select-game-handler :uri "/select-game") (index)
  (handle-cors)
  (setf (hunchentoot:content-type*) "application/json")
  (let* ((idx (parse-integer index))
         (game (nth idx *current-pgn-collection*)))
    (if game
        (progn
          (setf *current-game-moves* (cdr (assoc :moves game)))
          (setf *current-state* (initial-board))
          (cl-json:encode-json-to-string `((:success . t) (:move-count . ,(length *current-game-moves*))
                                            (:moves . ,(moves-to-san *current-game-moves*)))))
        (cl-json:encode-json-to-string '((:error . "Invalid game index"))))))

(hunchentoot:define-easy-handler (game-move-handler :uri "/game-move") (index)
  (handle-cors)
  (setf (hunchentoot:content-type*) "application/json")
  (let ((idx (parse-integer index)))
    (if (and *current-game-moves* (>= idx 0) (< idx (length *current-game-moves*)))
        (progn
          (apply-move *current-state* (nth idx *current-game-moves*))
          (cl-json:encode-json-to-string `((:success . t) (:state . ,(game-state-to-alist *current-state*)))))
        (cl-json:encode-json-to-string '((:error . "Invalid move index"))))))

(hunchentoot:define-easy-handler (load-fen-handler :uri "/load-fen") (fen)
  (handle-cors)
  (setf (hunchentoot:content-type*) "application/json")
  (when (eq (hunchentoot:request-method*) :options)
    (return-from load-fen-handler ""))
  (if (and fen (valid-fen-p fen))
      (progn
        (setf *current-state* (parse-fen fen))
        (setf *state-history* nil)
        (let ((state-alist (game-state-to-alist *current-state*)))
          (push `(:status . ,(string-downcase (symbol-name (get-game-status *current-state*)))) state-alist)
          (cl-json:encode-json-to-string `((:success . t) (:state . ,state-alist)))))
      (cl-json:encode-json-to-string '((:error . "Missing or invalid position")))))

(hunchentoot:define-easy-handler (legal-moves-handler :uri "/legal-moves") (sq)
  (handle-cors)
  (setf (hunchentoot:content-type*) "application/json")
  (if sq
      (let* ((sq-num (parse-integer sq))
             (moves (legal-moves *current-state* sq-num)))
        (cl-json:encode-json-to-string `((:success . t) (:moves . ,moves))))
      (cl-json:encode-json-to-string '((:error . "Missing sq parameter")))))

(hunchentoot:define-easy-handler (analyze-handler :uri "/analyze") (fen)
  (handle-cors)
  (setf (hunchentoot:content-type*) "application/json")
  ;; Hosted, each browser runs its own Stockfish (frontend/engine.js).
  (when (or (hosted-p) (and fen (not (valid-fen-p fen))))
    (setf (hunchentoot:return-code*) (if (hosted-p) 404 400))
    (return-from analyze-handler (cl-json:encode-json-to-string '((:error . "Can't analyze that here")))))
  (let* ((target-fen (or fen (generate-fen *current-state*)))
         (result (analyze-position target-fen)))
    (cl-json:encode-json-to-string 
     `((:success . t)
       (:score . ,(getf result :score))   ; White's point of view; +-10000 is mate
       (:best-move . ,(getf result :best-move))
       (:pv . ,(getf result :pv))
       (:line . ,(format nil "~{~A~^ ~}" (uci-line-to-san target-fen (or (getf result :pv) ""))))))))

;; An engine line in standard notation, for the browser's Stockfish.
(hunchentoot:define-easy-handler (san-line-handler :uri "/san-line") (fen line)
  (setf (hunchentoot:content-type*) "application/json")
  (if (and fen line (valid-fen-p fen) (< (length line) 400)
           (every (lambda (c) (find c "abcdefgh12345678nrq ")) line))
      (cl-json:encode-json-to-string `((:line . ,(format nil "~{~A~^ ~}" (uci-line-to-san fen line)))))
      (progn (setf (hunchentoot:return-code*) 400)
             (cl-json:encode-json-to-string '((:error . "Invalid line"))))))

;; What the pages need to know before they draw.
(hunchentoot:define-easy-handler (config-handler :uri "/api/config.js") ()
  (setf (hunchentoot:content-type*) "text/javascript; charset=utf-8"
        (hunchentoot:header-out "Cache-Control") "private, no-store")
  (format nil "window.CHESS = { hosted: ~:[false~;true~], user: ~A, games: ~:[false~;true~] };~%"
          (hosted-p) (cl-json:encode-json-to-string *user*) (probe-file (user-file "analysis/review-data.js"))))

;; Private, and without a .js name, so Cloudflare never keeps one user's games for another.
(hunchentoot:define-easy-handler (review-data-handler :uri "/api/review-data") ()
  (let ((path (user-file "analysis/review-data.js")))
    (setf (hunchentoot:header-out "Cache-Control") "private, no-cache")
    (if (probe-file path)
        (hunchentoot:handle-static-file path "text/javascript; charset=utf-8")
        (progn (setf (hunchentoot:content-type*) "text/javascript; charset=utf-8")
               "// No games yet"))))

(defun static-file-dispatcher (uri path)
  "Serves PATH at URI. no-cache makes the browser check for a newer file on every load;
unchanged files still come from its cache."
  (lambda (request)
    (when (string= (hunchentoot:script-name request) uri)
      (lambda ()
        (setf (hunchentoot:header-out "Cache-Control") "no-cache")
        ;; Browsers only run WebAssembly served as WebAssembly, a type Hunchentoot doesn't know.
        (if (equal (pathname-type path) "wasm")
            (hunchentoot:handle-static-file path "application/wasm")
            (hunchentoot:handle-static-file path))))))

(defun start-server (&key (port 8080))
  (when *acceptor*
    (hunchentoot:stop *acceptor*))
  (when (and (hosted-p) (not (and (access-issuer) (access-audience))))
    (error "CHESS_HOSTED needs CHESS_ACCESS_ISSUER and CHESS_ACCESS_AUD, so it knows whose sign-ins to trust."))
  
  ;; Reset dispatch table to avoid duplicates during restarts
  (setf hunchentoot:*dispatch-table* (list 'hunchentoot:dispatch-easy-handlers))
  
  ;; (init-new-game-log)
  
  ;; Serve static files explicitly. Each review tab has its own address; review.js reads it.
  (dolist (route '(("/" "frontend/index.html")
                   ("/openings" "frontend/review.html")
                   ("/tree" "frontend/review.html")
                   ("/mistakes" "frontend/review.html")
                   ("/games" "frontend/review.html")
                   ("/drill" "frontend/review.html")
                   ("/progress" "frontend/review.html")
                   ("/bookmarks" "frontend/review.html")
                   ("/chat" "frontend/review.html")
                   ("/index.html" "frontend/index.html")    ; old links
                   ("/style.css" "frontend/style.css")
                   ("/main.js" "frontend/main.js")
                   ("/review.html" "frontend/review.html")
                   ("/bookmarks.js" "frontend/bookmarks.js")
                   ("/review.js" "frontend/review.js")
                   ("/chat.js" "frontend/chat.js")
                   ("/signs.js" "frontend/signs.js")
                   ("/drill.js" "frontend/drill.js")
                   ("/engine.js" "frontend/engine.js")
                   ("/help" "frontend/help.html")
                   ("/help.js" "frontend/help.js")
                   ("/import" "frontend/import.html")
                   ("/import.js" "frontend/import.js")
                   ("/stockfish/stockfish-19-lite-single.js" "frontend/stockfish/stockfish-19-lite-single.js")
                   ("/stockfish/stockfish-19-lite-single.wasm" "frontend/stockfish/stockfish-19-lite-single.wasm")
                   ("/stockfish/LICENSE.txt" "frontend/stockfish/LICENSE.txt")))
    (push (static-file-dispatcher (first route) (merge-pathnames (second route) *default-pathname-defaults*))
          hunchentoot:*dispatch-table*))

  (setf *acceptor* (make-instance 'chess-acceptor :port port
                                    ;; Local only by default: /chat spends the API key.
                                    :address (or (uiop:getenv "CHESS_HOST") "127.0.0.1")))
  (hunchentoot:start *acceptor*)
  (format t "Chess engine server started on port ~A~%" port))

(defun stop-server ()
  (when *acceptor*
    (hunchentoot:stop *acceptor*))
  (setf *acceptor* nil))
