;;; my-core.el --- Core editor behavior -*- lexical-binding: t; -*-

;;; Code:

(require 'json)
(require 'subr-x)

(defun my-mise-command ()
  "Return the mise executable used by this configuration, if installed."
  (or (executable-find "mise")
      (seq-find #'file-executable-p
                (list (expand-file-name "~/.local/bin/mise")
                      "/opt/homebrew/bin/mise"
                      "/usr/local/bin/mise"))))

(defun my-load-mise-environment ()
  "Load this repository's pinned mise environment into Emacs."
  (when-let* ((mise (my-mise-command))
              (config (expand-file-name "mise.toml"
                                        my-emacs-repository-directory))
              ((file-readable-p config)))
    (with-temp-buffer
      (let ((default-directory my-emacs-repository-directory))
        (when (zerop (process-file mise nil t nil "env" "--json"))
          (let ((environment
                 (json-parse-string (buffer-string)
                                    :object-type 'hash-table)))
            (maphash (lambda (name value) (setenv name value)) environment)
            (when-let* ((path (gethash "PATH" environment)))
              (setq exec-path (parse-colon-path path)))))))))

(use-package no-littering
  :demand t
  :config
  (setq backup-directory-alist
        `((".*" . ,(no-littering-expand-var-file-name "backup/")))
        auto-save-file-name-transforms
        `((".*" ,(no-littering-expand-var-file-name "auto-save/") t))
        custom-file (no-littering-expand-etc-file-name "custom.el"))
  (when (file-readable-p custom-file)
    (load custom-file nil t)))

(use-package gcmh
  :demand t
  :custom
  (gcmh-idle-delay 'auto)
  (gcmh-high-cons-threshold (* 128 1024 1024))
  :config
  (gcmh-mode 1))

(use-package exec-path-from-shell
  :if (memq window-system '(mac ns x))
  :config
  (exec-path-from-shell-initialize))

;; A graphical Emacs may not inherit shell activation.  Always prefer the
;; committed project toolchain over whichever compilers happen to be global.
(my-load-mise-environment)

(dolist (directory '("/opt/homebrew/opt/llvm@20/bin"
                     "/usr/local/opt/llvm@20/bin"
                     "/opt/homebrew/opt/llvm/bin"
                     "/usr/local/opt/llvm/bin"))
  (when (file-directory-p directory)
    (add-to-list 'exec-path directory)
    (setenv "PATH" (concat directory path-separator (getenv "PATH")))))

(use-package emacs
  :straight nil
  :init
  (setq-default indent-tabs-mode nil
                tab-width 4
                fill-column 100)
  (setq use-short-answers t
        require-final-newline t
        create-lockfiles nil
        make-backup-files t
        backup-by-copying t
        delete-old-versions t
        version-control t
        ring-bell-function #'ignore
        scroll-conservatively 101
        scroll-margin 3
        mouse-wheel-progressive-speed nil
        select-enable-clipboard t
        save-interprogram-paste-before-kill t
        tab-always-indent 'complete
        completion-ignore-case t
        read-buffer-completion-ignore-case t
        read-file-name-completion-ignore-case t)
  :config
  (prefer-coding-system 'utf-8)
  (delete-selection-mode 1)
  (electric-pair-mode 1)
  (show-paren-mode 1)
  (global-auto-revert-mode 1)
  (save-place-mode 1)
  (savehist-mode 1)
  (recentf-mode 1)
  (repeat-mode 1)
  (column-number-mode 1)
  (setq show-paren-delay 0
        global-auto-revert-non-file-buffers t
        recentf-max-saved-items 300))

(use-package ansi-color
  :straight nil
  :hook (compilation-filter . ansi-color-compilation-filter))

(provide 'my-core)
;;; my-core.el ends here
