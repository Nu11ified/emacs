;;; eglot-smoke.el --- Exercise every configured language server -*- lexical-binding: t; -*-

(require 'eglot)

(setq eglot-sync-connect 15)

(defconst emacs-ide-eglot-fixtures
  '("tests/fixtures/cpp/main.cpp"
    "tests/fixtures/go/main.go"
    "tests/fixtures/typescript/main.ts"
    "tests/fixtures/python/main.py"
    "tests/fixtures/lua/main.lua"))

(let ((eglot-autoshutdown nil))
  (dolist (relative-file emacs-ide-eglot-fixtures)
    (let* ((file (expand-file-name relative-file my-emacs-repository-directory))
           (buffer (find-file-noselect file)))
      (with-current-buffer buffer
        (message "Eglot smoke: %s (%s)" relative-file major-mode)
        (call-interactively #'eglot)
        (let ((deadline (+ (float-time) 20.0)))
          (while (and (not (eglot-current-server))
                      (< (float-time) deadline))
            (accept-process-output nil 0.1))
          (unless (eglot-current-server)
            (error "Eglot did not connect for %s" relative-file)))
        (set-buffer-modified-p nil)))))

(princ "EGLOT_SMOKE_OK\n")
