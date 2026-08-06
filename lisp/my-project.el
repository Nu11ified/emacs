;;; my-project.el --- Projects, Git, diffs, and terminals -*- lexical-binding: t; -*-

;;; Code:

(require 'project)

(defun my-project-root ()
  "Return the current project root or `default-directory'."
  (if-let* ((project (project-current)))
      (project-root project)
    default-directory))

(use-package project
  :straight nil
  :bind-keymap ("C-c p" . project-prefix-map)
  :custom
  (project-switch-commands
   '((project-find-file "Find file")
     (project-find-regexp "Search")
     (project-dired "Dired")
     (magit-project-status "Magit")
     (project-compile "Compile"))))

(use-package magit
  :bind (("C-x g" . magit-status)
         ("C-c g b" . magit-blame-addition)))

(use-package diff-hl
  :hook ((prog-mode . diff-hl-mode)
         (text-mode . diff-hl-mode)
         (dired-mode . diff-hl-dired-mode))
  :config
  (diff-hl-flydiff-mode 1)
  (add-hook 'magit-pre-refresh-hook #'diff-hl-magit-pre-refresh)
  (add-hook 'magit-post-refresh-hook #'diff-hl-magit-post-refresh))

(use-package ediff
  :straight nil
  :custom
  (ediff-window-setup-function #'ediff-setup-windows-plain)
  (ediff-split-window-function #'split-window-horizontally))

(use-package vterm
  :commands vterm
  :bind (("C-c `" . vterm))
  :custom
  (vterm-max-scrollback 10000))

(provide 'my-project)
;;; my-project.el ends here
