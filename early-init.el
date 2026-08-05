;;; early-init.el --- Early Emacs initialization -*- lexical-binding: t; -*-

;;; Commentary:

;; Settings that should take effect before package and frame initialization.

;;; Code:

;; Keep package.el from loading packages before init.el configures it.
(setq package-enable-at-startup nil)

;; Avoid an unnecessary resize while the initial frame is being built.
(setq frame-inhibit-implied-resize t)

;;; early-init.el ends here
