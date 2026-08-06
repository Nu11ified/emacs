;;; my-org.el --- Reproducible Org workspace -*- lexical-binding: t; -*-

;;; Commentary:

;; A complete, portable Org baseline.  Set ORG_DIRECTORY per machine when the
;; default ~/org location is not appropriate.

;;; Code:

(use-package org
  :straight nil
  :bind (("C-c a" . org-agenda)
         ("C-c c" . org-capture)
         ("C-c l" . org-store-link))
  :hook ((org-mode . visual-line-mode)
         (org-mode . org-indent-mode))
  :init
  (setq org-directory
        (file-name-as-directory
         (expand-file-name (or (getenv "ORG_DIRECTORY") "~/org")))
        org-default-notes-file (expand-file-name "inbox.org" org-directory)
        org-agenda-files (list org-directory)
        org-log-done 'time
        org-log-into-drawer t
        org-return-follows-link t
        org-startup-indented t
        org-startup-folded 'content
        org-use-speed-commands t
        org-use-sub-superscripts '{}
        org-src-fontify-natively t
        org-src-tab-acts-natively t
        org-src-window-setup 'current-window
        org-edit-src-content-indentation 0
        org-confirm-babel-evaluate t
        org-todo-keywords
        '((sequence "TODO(t)" "NEXT(n)" "WAIT(w@/!)" "|"
                    "DONE(d!)" "CANCELLED(c@)"))
        org-refile-targets '((org-agenda-files :maxlevel . 3))
        org-capture-templates
        '(("t" "Task" entry
           (file+headline "inbox.org" "Tasks")
           "* TODO %?\n:PROPERTIES:\n:CREATED: %U\n:END:\n%i\n%a")
          ("n" "Note" entry
           (file+headline "notes.org" "Notes")
           "* %? :note:\n:PROPERTIES:\n:CREATED: %U\n:END:\n%i\n%a")
          ("j" "Journal" entry
           (file+olp+datetree "journal.org")
           "* %<%H:%M> %?\n%i\n%a")))
  :config
  (make-directory org-directory t)
  (require 'org-tempo)
  (add-to-list 'org-structure-template-alist '("el" . "src emacs-lisp"))
  (add-to-list 'org-structure-template-alist '("py" . "src python"))
  (add-to-list 'org-structure-template-alist '("sh" . "src shell"))
  (org-babel-do-load-languages
   'org-babel-load-languages
   '((C . t)
     (emacs-lisp . t)
     (python . t)
     (shell . t))))

(use-package org-modern
  :after org
  :hook (org-mode . org-modern-mode)
  :custom
  (org-modern-star 'replace)
  (org-modern-table nil)
  (org-modern-timestamp t))

(provide 'my-org)
;;; my-org.el ends here
