;;; init.el --- Nu11ified portable Emacs IDE -*- lexical-binding: t; -*-

;;; Commentary:

;; This is a custom, modular IDE configuration.  Upstream projects may inspire
;; behavior, but the editor implementation lives here and is versioned here.

;;; Code:

(defconst my-emacs-repository-directory
  (file-name-directory (or load-file-name buffer-file-name))
  "Absolute path to this Emacs configuration repository.")

;; Bootstrap straight.el from a fixed installer revision.  The generated
;; versions/default.el lockfile pins every activated package repository.
(defvar bootstrap-version)
(setq straight-repository-branch "develop")
(let* ((bootstrap-version 7)
       (bootstrap-file
        (expand-file-name "straight/repos/straight.el/bootstrap.el"
                          user-emacs-directory))
       (bootstrap-url
        (concat
         "https://raw.githubusercontent.com/radian-software/straight.el/"
         "adb0fb37bc5fc298f5ed9f61447cfe379fff77ed/install.el")))
  (unless (file-exists-p bootstrap-file)
    (with-current-buffer
        (url-retrieve-synchronously bootstrap-url 'silent 'inhibit-cookies)
      (goto-char (point-max))
      (eval-print-last-sexp)))
  (load bootstrap-file nil 'nomessage))

(setq straight-use-package-by-default t
      straight-check-for-modifications '(check-on-save find-when-checking)
      use-package-always-defer nil
      use-package-expand-minimally t)

(straight-use-package 'use-package)
(require 'use-package)

(add-to-list 'load-path
             (expand-file-name "lisp" my-emacs-repository-directory))

(require 'my-core)
(require 'my-ui)
(require 'my-completion)
(require 'my-project)
(require 'my-ide)
(require 'my-org)
(require 'my-t3)
(require 'my-cliproxy)

;; Bootstrap and CI set this only when package repositories should be reset to
;; the exact revisions in straight/versions/default.el.
(when (and (getenv "EMACS_THAW_VERSIONS")
           (file-readable-p
            (expand-file-name "straight/versions/default.el"
                              user-emacs-directory)))
  (straight-thaw-versions))

(add-hook 'emacs-startup-hook
          (lambda ()
            (setq gc-cons-threshold (* 64 1024 1024)
                  gc-cons-percentage 0.1)
            (message "Emacs IDE ready in %.2fs with %d garbage collections"
                     (float-time
                      (time-subtract after-init-time before-init-time))
                     gcs-done)))

;;; init.el ends here
