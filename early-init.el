;;; early-init.el --- Early startup for the portable IDE -*- lexical-binding: t; -*-

;;; Commentary:

;; Keep the first frame fast and visually stable.  Package and feature setup
;; belongs in init.el and lisp/.

;;; Code:

(setq package-enable-at-startup nil
      package-quickstart nil
      frame-inhibit-implied-resize t
      frame-resize-pixelwise t
      inhibit-startup-screen t
      inhibit-startup-message t
      initial-scratch-message nil
      use-dialog-box nil
      use-file-dialog nil
      native-comp-async-report-warnings-errors 'silent
      load-prefer-newer t
      gc-cons-threshold most-positive-fixnum
      gc-cons-percentage 0.6)

(setq default-frame-alist
      '((menu-bar-lines . 0)
        (tool-bar-lines . 0)
        (vertical-scroll-bars . nil)
        (horizontal-scroll-bars . nil)
        (font . "JetBrains Mono-13")
        (width . 120)
        (height . 42)
        (background-color . "#1f2430")
        (foreground-color . "#d8dee9")))

(menu-bar-mode -1)
(when (fboundp 'tool-bar-mode) (tool-bar-mode -1))
(when (fboundp 'scroll-bar-mode) (scroll-bar-mode -1))
(when (fboundp 'horizontal-scroll-bar-mode)
  (horizontal-scroll-bar-mode -1))

;;; early-init.el ends here
